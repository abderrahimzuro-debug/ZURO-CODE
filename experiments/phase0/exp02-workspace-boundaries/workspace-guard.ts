import { lstatSync, realpathSync, readlinkSync, statSync } from 'node:fs';
import path from 'node:path';

export type BoundaryViolationCode =
  | 'invalid_workspace_root'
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

function validatePortableSegmentHazards(rawInput: string): void {
  if (rawInput.includes('\0') || /[\x00-\x1f]/.test(rawInput)) {
    throw new WorkspaceBoundaryError(
      'null_byte_or_control_char',
      rawInput,
      'Path contains null byte or ASCII control character.'
    );
  }

  // Strip optional leading Windows drive letter (e.g. "C:") before checking for NTFS Alternate Data Streams ":"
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
        `Segment "${segment}" ends with a dot or space (unsafe on Windows Win32 normalization).`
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
    let resolvedRoot: string;
    try {
      resolvedRoot = realpathSync(workspaceRoot);
      const st = statSync(resolvedRoot);
      if (!st.isDirectory()) {
        throw new Error('Workspace root is not a directory.');
      }
    } catch (err) {
      throw new WorkspaceBoundaryError(
        'invalid_workspace_root',
        workspaceRoot,
        `Invalid workspace root: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    this.canonicalRoot = resolvedRoot;
    this.allowIntraWorkspaceSymlinks = options.allowIntraWorkspaceSymlinks ?? false;
  }

  /**
   * Resolves a user/agent-supplied relative or absolute path strictly within canonicalRoot.
   * Safe for both existing paths (read/delete) and not-yet-existing leaf paths (create/write).
   */
  resolveSafePath(candidateInput: string): string {
    validatePortableSegmentHazards(candidateInput);

    if (candidateInput.startsWith('\\\\')) {
      throw new WorkspaceBoundaryError(
        'windows_unc_or_device_namespace',
        candidateInput,
        'UNC and Win32 device namespace paths are forbidden.'
      );
    }

    const joined = path.isAbsolute(candidateInput)
      ? path.resolve(candidateInput)
      : path.resolve(this.canonicalRoot, candidateInput);

    if (!isStrictlyWithinOrEqual(this.canonicalRoot, joined, path.sep)) {
      throw new WorkspaceBoundaryError(
        'path_traversal_outside_root',
        candidateInput,
        `Resolved path "${joined}" escapes workspace root "${this.canonicalRoot}".`
      );
    }

    // Walk every prefix inside workspace root to detect symlinks (including intermediate directory symlinks)
    const relativeFromRoot = path.relative(this.canonicalRoot, joined);
    if (relativeFromRoot === '') {
      return this.canonicalRoot;
    }

    const parts = relativeFromRoot.split(path.sep);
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
            `Symlink "${currentLexical}" resolves outside workspace root to "${targetReal}".`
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
}

/**
 * Pure Win32 path boundary verifier using node:path.win32 so Windows drive-letter,
 * UNC, device-namespace, case-insensitivity, and backslash traversal rules can be
 * deterministically tested even on non-Windows CI hosts.
 */
export function validateWin32LexicalBoundary(win32WorkspaceRoot: string, candidateInput: string): string {
  if (candidateInput.startsWith('\\\\')) {
    throw new WorkspaceBoundaryError(
      'windows_unc_or_device_namespace',
      candidateInput,
      'Windows UNC and \\\\?\\ / \\\\.\\ device paths are forbidden.'
    );
  }

  validatePortableSegmentHazards(candidateInput);

  // Reject drive-relative paths like "C:foo\bar" (has drive letter not followed by \ or /)
  if (/^[a-zA-Z]:(?![\\/])/.test(candidateInput)) {
    throw new WorkspaceBoundaryError(
      'path_traversal_outside_root',
      candidateInput,
      'Windows drive-relative paths (e.g. "C:subdir") are ambiguous and forbidden.'
    );
  }

  const normalizedRoot = path.win32.resolve(win32WorkspaceRoot).replace(/\\+$/, '');
  const resolvedCandidate = path.win32.isAbsolute(candidateInput)
    ? path.win32.resolve(candidateInput)
    : path.win32.resolve(normalizedRoot, candidateInput);

  const rootLower = normalizedRoot.toLowerCase();
  const candidateLower = resolvedCandidate.toLowerCase();

  if (candidateLower !== rootLower && !candidateLower.startsWith(rootLower + '\\')) {
    throw new WorkspaceBoundaryError(
      'path_traversal_outside_root',
      candidateInput,
      `Win32 path "${resolvedCandidate}" escapes workspace root "${normalizedRoot}".`
    );
  }

  return resolvedCandidate;
}
