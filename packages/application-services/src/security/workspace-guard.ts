import { lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export type BoundaryViolationCode =
  | 'invalid_workspace_root'
  | 'forbidden_system_directory'
  | 'protected_git_internals'
  | 'null_byte_or_control_char'
  | 'windows_reserved_device_name'
  | 'windows_alternate_data_stream'
  | 'windows_trailing_dot_or_space'
  | 'windows_unc_or_device_namespace'
  | 'path_traversal_outside_root'
  | 'symlink_disallowed'
  | 'symlink_escapes_workspace'
  | 'dangling_symlink';

export class WorkspaceBoundaryError extends Error {
  readonly code: BoundaryViolationCode;
  readonly candidatePath: string;

  constructor(code: BoundaryViolationCode, candidatePath: string, message: string) {
    super(message);
    this.name = 'WorkspaceBoundaryError';
    this.code = code;
    this.candidatePath = candidatePath;
  }
}

export interface WorkspaceGuardOptions {
  allowIntraWorkspaceSymlinks?: boolean;
}

const WINDOWS_RESERVED_BASENAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const FORBIDDEN_SYSTEM_PREFIXES_POSIX = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/sbin',
  '/bin',
  '/usr',
  '/lib',
  '/lib64',
  '/var/run'
];

export function assertSafeWorkspaceRootCandidate(rawDirPath: string): string {
  if (!rawDirPath || rawDirPath.trim().length === 0) {
    throw new WorkspaceBoundaryError('invalid_workspace_root', rawDirPath, 'Directory path cannot be empty.');
  }
  if (rawDirPath.includes('\0') || /[\x00-\x1f]/.test(rawDirPath)) {
    throw new WorkspaceBoundaryError(
      'null_byte_or_control_char',
      rawDirPath,
      'Directory path contains null byte or control character.'
    );
  }

  let canonical: string;
  try {
    canonical = realpathSync(rawDirPath);
    const st = statSync(canonical);
    if (!st.isDirectory()) {
      throw new Error('Target is not a directory.');
    }
  } catch (err) {
    throw new WorkspaceBoundaryError(
      'invalid_workspace_root',
      rawDirPath,
      `Cannot open directory: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const parsed = path.parse(canonical);
  if (canonical === parsed.root) {
    throw new WorkspaceBoundaryError(
      'forbidden_system_directory',
      rawDirPath,
      'Filesystem root cannot be selected as a project workspace.'
    );
  }

  if (process.platform !== 'win32') {
    for (const sysPrefix of FORBIDDEN_SYSTEM_PREFIXES_POSIX) {
      if (canonical === sysPrefix || canonical.startsWith(`${sysPrefix}/`)) {
        throw new WorkspaceBoundaryError(
          'forbidden_system_directory',
          rawDirPath,
          `System directory "${sysPrefix}" cannot be selected as a project workspace.`
        );
      }
    }
  }

  return canonical;
}

function validatePortableSegmentHazards(rawInput: string): void {
  if (rawInput.includes('\0') || /[\x00-\x1f]/.test(rawInput)) {
    throw new WorkspaceBoundaryError(
      'null_byte_or_control_char',
      rawInput,
      'Path contains null byte or ASCII control character.'
    );
  }

  const withoutDrive = rawInput.replace(/^[a-zA-Z]:/, '');
  if (withoutDrive.includes(':')) {
    throw new WorkspaceBoundaryError(
      'windows_alternate_data_stream',
      rawInput,
      'Colon in path segment rejected (Windows NTFS Alternate Data Stream hazard).'
    );
  }

  const segments = withoutDrive.split(/[\\/]+/).filter((s) => s.length > 0 && s !== '.' && s !== '..');
  for (const segment of segments) {
    if (segment.endsWith('.') || segment.endsWith(' ')) {
      throw new WorkspaceBoundaryError(
        'windows_trailing_dot_or_space',
        rawInput,
        `Segment "${segment}" ends with a dot or space.`
      );
    }
    if (WINDOWS_RESERVED_BASENAME_RE.test(segment)) {
      throw new WorkspaceBoundaryError(
        'windows_reserved_device_name',
        rawInput,
        `Segment "${segment}" matches a Windows reserved device name.`
      );
    }
  }
}

function isStrictlyWithinOrEqual(canonicalRoot: string, candidateCanonical: string, sep: string): boolean {
  const normRoot = process.platform === 'win32' ? canonicalRoot.toLowerCase() : canonicalRoot;
  const normCandidate = process.platform === 'win32' ? candidateCanonical.toLowerCase() : candidateCanonical;
  if (normCandidate === normRoot) {
    return true;
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : normRoot + sep;
  return normCandidate.startsWith(prefix);
}

export class WorkspaceBoundaryGuard {
  readonly canonicalRoot: string;
  private readonly allowIntraWorkspaceSymlinks: boolean;

  constructor(workspaceRoot: string, options: WorkspaceGuardOptions = {}) {
    this.canonicalRoot = assertSafeWorkspaceRootCandidate(workspaceRoot);
    this.allowIntraWorkspaceSymlinks = options.allowIntraWorkspaceSymlinks ?? false;
  }

  resolveSafePath(candidateInput: string, options: { forbidGitInternals?: boolean } = {}): string {
    validatePortableSegmentHazards(candidateInput);

    if (candidateInput.startsWith('\\\\')) {
      throw new WorkspaceBoundaryError(
        'windows_unc_or_device_namespace',
        candidateInput,
        'UNC and Win32 device namespace paths are forbidden.'
      );
    }

    const normalizedCandidate = candidateInput === '' ? '.' : candidateInput;
    const joined = path.isAbsolute(normalizedCandidate)
      ? path.resolve(normalizedCandidate)
      : path.resolve(this.canonicalRoot, normalizedCandidate);

    if (!isStrictlyWithinOrEqual(this.canonicalRoot, joined, path.sep)) {
      throw new WorkspaceBoundaryError(
        'path_traversal_outside_root',
        candidateInput,
        `Resolved path "${joined}" escapes workspace root "${this.canonicalRoot}".`
      );
    }

    const relativeFromRoot = path.relative(this.canonicalRoot, joined);
    if (relativeFromRoot === '') {
      return this.canonicalRoot;
    }

    const parts = relativeFromRoot.split(path.sep);
    if (options.forbidGitInternals && parts[0]?.toLowerCase() === '.git') {
      throw new WorkspaceBoundaryError(
        'protected_git_internals',
        candidateInput,
        'Direct modification of .git internal metadata is forbidden.'
      );
    }

    let currentLexical = this.canonicalRoot;
    let deepestExistingCanonical = this.canonicalRoot;
    let missingTail: string[] = [];

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      currentLexical = path.join(currentLexical, part);

      let lst;
      try {
        lst = lstatSync(currentLexical);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          missingTail = parts.slice(i);
          break;
        }
        throw err;
      }

      if (lst.isSymbolicLink()) {
        if (!this.allowIntraWorkspaceSymlinks) {
          throw new WorkspaceBoundaryError(
            'symlink_disallowed',
            candidateInput,
            `Symlink encountered at "${currentLexical}" and symlink policy is deny.`
          );
        }

        let targetReal: string;
        try {
          targetReal = realpathSync(currentLexical);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            const rawTarget = readlinkSync(currentLexical);
            throw new WorkspaceBoundaryError(
              'dangling_symlink',
              candidateInput,
              `Dangling symlink "${currentLexical}" -> "${rawTarget}" rejected.`
            );
          }
          throw err;
        }

        if (!isStrictlyWithinOrEqual(this.canonicalRoot, targetReal, path.sep)) {
          throw new WorkspaceBoundaryError(
            'symlink_escapes_workspace',
            candidateInput,
            `Symlink "${currentLexical}" resolves outside workspace root.`
          );
        }
        deepestExistingCanonical = targetReal;
      } else {
        deepestExistingCanonical = realpathSync(currentLexical);
        if (!isStrictlyWithinOrEqual(this.canonicalRoot, deepestExistingCanonical, path.sep)) {
          throw new WorkspaceBoundaryError(
            'path_traversal_outside_root',
            candidateInput,
            `Canonical ancestor "${deepestExistingCanonical}" is outside workspace root.`
          );
        }
      }
    }

    const finalCanonical =
      missingTail.length > 0 ? path.join(deepestExistingCanonical, ...missingTail) : deepestExistingCanonical;

    if (!isStrictlyWithinOrEqual(this.canonicalRoot, finalCanonical, path.sep)) {
      throw new WorkspaceBoundaryError(
        'path_traversal_outside_root',
        candidateInput,
        `Final canonical path "${finalCanonical}" escapes workspace root.`
      );
    }

    return finalCanonical;
  }

  toRelativePosix(canonicalPath: string): string {
    const rel = path.relative(this.canonicalRoot, canonicalPath);
    return rel.split(path.sep).join('/');
  }
}
