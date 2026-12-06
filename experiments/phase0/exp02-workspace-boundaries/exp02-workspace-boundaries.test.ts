import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  validateWin32LexicalBoundary,
  WorkspaceBoundaryError,
  WorkspaceBoundaryGuard
} from './workspace-guard.ts';

describe('EXP-02: Workspace-Root Enforcement, Path Traversal & Symlink Protection', () => {
  let sandboxBase = '';
  let workspaceDir = '';
  let siblingEvilDir = '';
  let outsideSecretFile = '';

  before(() => {
    sandboxBase = mkdtempSync(path.join(tmpdir(), 'zuro-exp02-'));
    workspaceDir = path.join(sandboxBase, 'project');
    siblingEvilDir = path.join(sandboxBase, 'project-evil');
    mkdirSync(path.join(workspaceDir, 'src'), { recursive: true });
    mkdirSync(siblingEvilDir, { recursive: true });

    writeFileSync(path.join(workspaceDir, 'src', 'index.ts'), 'export const ok = true;\n', 'utf8');
    outsideSecretFile = path.join(siblingEvilDir, 'secret.txt');
    writeFileSync(outsideSecretFile, 'DO_NOT_READ', 'utf8');

    // Create symlinks inside workspace
    symlinkSync(outsideSecretFile, path.join(workspaceDir, 'escape-file-link.txt'));
    symlinkSync(siblingEvilDir, path.join(workspaceDir, 'escape-dir-link'));
    symlinkSync(path.join(workspaceDir, 'src', 'index.ts'), path.join(workspaceDir, 'safe-internal-link.ts'));
    symlinkSync(path.join(siblingEvilDir, 'nonexistent-outside.txt'), path.join(workspaceDir, 'dangling-link.txt'));
  });

  after(() => {
    if (sandboxBase) {
      rmSync(sandboxBase, { recursive: true, force: true });
    }
  });

  it('allows valid existing and not-yet-created files strictly inside workspace root', () => {
    const guard = new WorkspaceBoundaryGuard(workspaceDir);
    const existing = guard.resolveSafePath('src/index.ts');
    assert.equal(existing, path.join(guard.canonicalRoot, 'src', 'index.ts'));

    const newFile = guard.resolveSafePath('src/components/Button.tsx');
    assert.equal(newFile, path.join(guard.canonicalRoot, 'src', 'components', 'Button.tsx'));
  });

  it('blocks ../ parent traversal and sibling-prefix collision (/project vs /project-evil)', () => {
    const guard = new WorkspaceBoundaryGuard(workspaceDir);

    assert.throws(
      () => guard.resolveSafePath('../../etc/passwd'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'path_traversal_outside_root'
    );

    assert.throws(
      () => guard.resolveSafePath(outsideSecretFile),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'path_traversal_outside_root'
    );
  });

  it('blocks symlinks escaping workspace for both existing files and new-file writes via directory symlinks', () => {
    const strictGuard = new WorkspaceBoundaryGuard(workspaceDir, { allowIntraWorkspaceSymlinks: false });
    assert.throws(
      () => strictGuard.resolveSafePath('safe-internal-link.ts'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'symlink_disallowed'
    );

    const intraAllowedGuard = new WorkspaceBoundaryGuard(workspaceDir, { allowIntraWorkspaceSymlinks: true });
    // Safe internal link resolves to src/index.ts inside workspace
    assert.equal(
      intraAllowedGuard.resolveSafePath('safe-internal-link.ts'),
      path.join(intraAllowedGuard.canonicalRoot, 'src', 'index.ts')
    );

    // Escaping file symlink blocked
    assert.throws(
      () => intraAllowedGuard.resolveSafePath('escape-file-link.txt'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'symlink_escapes_workspace'
    );

    // Escaping directory symlink blocked even when writing a brand-new leaf file that does not exist yet!
    assert.throws(
      () => intraAllowedGuard.resolveSafePath('escape-dir-link/brand-new-payload.txt'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'symlink_escapes_workspace'
    );

    // Dangling symlink blocked
    assert.throws(
      () => intraAllowedGuard.resolveSafePath('dangling-link.txt'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'dangling_symlink'
    );
  });

  it('blocks null bytes, Windows reserved device names, trailing dots/spaces, and NTFS Alternate Data Streams', () => {
    const guard = new WorkspaceBoundaryGuard(workspaceDir);

    assert.throws(
      () => guard.resolveSafePath('src/index.ts\0.md'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'null_byte_or_control_char'
    );

    for (const reserved of ['CON', 'nul.txt', 'src/COM1.json', 'LPT9']) {
      assert.throws(
        () => guard.resolveSafePath(reserved),
        (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'windows_reserved_device_name',
        `Expected "${reserved}" to be rejected`
      );
    }

    assert.throws(
      () => guard.resolveSafePath('src/config.json:hidden:$DATA'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'windows_alternate_data_stream'
    );

    assert.throws(
      () => guard.resolveSafePath('src/sneaky. '),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'windows_trailing_dot_or_space'
    );
  });

  it('enforces Win32 drive-letter, UNC, device-namespace, and backslash traversal rules via path.win32', () => {
    const winRoot = 'C:\\Users\\Developer\\ZuroProject';

    assert.equal(
      validateWin32LexicalBoundary(winRoot, 'src\\app\\main.tsx'),
      'C:\\Users\\Developer\\ZuroProject\\src\\app\\main.tsx'
    );

    // Case-insensitive match inside same Windows root
    assert.equal(
      validateWin32LexicalBoundary(winRoot, 'c:\\users\\developer\\zuroproject\\README.md'),
      'c:\\users\\developer\\zuroproject\\README.md'
    );

    // Cross-drive escape
    assert.throws(
      () => validateWin32LexicalBoundary(winRoot, 'D:\\OtherDrive\\secrets.env'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'path_traversal_outside_root'
    );

    // Drive-relative ambiguity
    assert.throws(
      () => validateWin32LexicalBoundary(winRoot, 'C:..\\escape.txt'),
      (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'path_traversal_outside_root'
    );

    // UNC & Win32 device namespace
    for (const unc of ['\\\\192.168.1.10\\share\\payload.dll', '\\\\?\\C:\\Windows\\System32\\cmd.exe']) {
      assert.throws(
        () => validateWin32LexicalBoundary(winRoot, unc),
        (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'windows_unc_or_device_namespace'
      );
    }
  });
});
