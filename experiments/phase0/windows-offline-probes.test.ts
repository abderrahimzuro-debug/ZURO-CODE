import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { probeDesktopHostEnvironment } from './exp01-desktop-shell/tauri-capability-validator.ts';
import { WorkspaceBoundaryError, WorkspaceBoundaryGuard } from './exp02-workspace-boundaries/workspace-guard.ts';
import { SqliteSessionStore } from './exp04-sqlite-persistence/sqlite-store.ts';
import { LocalGitWorkflowController } from './exp07-git-workflows/git-workflow.ts';

/**
 * Unmocked Offline Windows Host Validation Probes (NO API KEYS REQUIRED).
 *
 * Covers:
 * - PROBE-01 -> EXP-01 & EXP-08 (ARCH-001, ARCH-006): Windows win32 OS, Rust/Cargo, WebView2 Evergreen
 * - PROBE-02 -> EXP-02 (SEC-001): Native Windows NTFS directory junction (mklink /J) & symlink confinement
 * - PROBE-03 -> EXP-03 (SEC-001, REPO-004): Windows Credential Manager (cmdkey.exe) write/list/delete lifecycle
 * - PROBE-07 -> EXP-04 (ARCH-002, DATA-001): Windows %LOCALAPPDATA% NTFS SQLite WAL & handle-lock restore
 * - PROBE-08 -> EXP-07 (GIT-001): Git for Windows CRLF (core.autocrlf=true) & longpaths (>260 chars) workflow
 *
 * On Linux containers these probes execute without mocks and FAIL because win32 OS,
 * Rust/Cargo, WebView2, NTFS junctions, Windows Credential Manager, %LOCALAPPDATA%,
 * and Git for Windows are unavailable.
 */
describe('Phase 0 Offline Windows Host Probes (No API Keys Required)', () => {
  it('PROBE-01 [EXP-01, EXP-08 | ARCH-001, ARCH-006]: Windows win32 host, Rust/Cargo toolchain, and Edge WebView2 runtime', () => {
    const probe = probeDesktopHostEnvironment();
    assert.equal(
      probe.readyForWindowsTauriBuild,
      true,
      `Host missing Windows/Tauri prerequisites: ${probe.missingRequirements.join(' | ')}`
    );

    const regChecks = [
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
      'HKCU\\Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    ];
    let webviewVersion = '';
    for (const key of regChecks) {
      try {
        const out = execFileSync('reg.exe', ['query', key, '/v', 'pv'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        });
        if (out.includes('REG_SZ')) {
          webviewVersion = out.trim();
          break;
        }
      } catch {
        // Try next registry hive
      }
    }
    assert.ok(webviewVersion.length > 0, 'Edge WebView2 Evergreen runtime registry entry (pv) not found.');
  });

  it('PROBE-02 [EXP-02 | SEC-001]: Native Windows NTFS directory junction (mklink /J) escape blocking', () => {
    assert.equal(
      process.platform,
      'win32',
      `Native NTFS directory junction test requires win32; current platform is "${process.platform}".`
    );

    const baseDir = mkdtempSync(path.join(tmpdir(), 'zuro-ntfs-junc-'));
    try {
      const wsDir = path.join(baseDir, 'workspace');
      const outsideDir = path.join(baseDir, 'outside-target');
      mkdirSync(wsDir, { recursive: true });
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(path.join(outsideDir, 'secret.txt'), 'OUTSIDE_DATA', 'utf8');

      const junctionPath = path.join(wsDir, 'junction-escape');
      execFileSync('cmd.exe', ['/d', '/s', '/c', `mklink /J "${junctionPath}" "${outsideDir}"`], {
        stdio: ['ignore', 'pipe', 'pipe']
      });

      const guardStrict = new WorkspaceBoundaryGuard(wsDir, { allowIntraWorkspaceSymlinks: false });
      assert.throws(
        () => guardStrict.resolveSafePath('junction-escape\\secret.txt'),
        (err: unknown) => err instanceof WorkspaceBoundaryError
      );

      const guardIntra = new WorkspaceBoundaryGuard(wsDir, { allowIntraWorkspaceSymlinks: true });
      assert.throws(
        () => guardIntra.resolveSafePath('junction-escape\\secret.txt'),
        (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'symlink_escapes_workspace'
      );
      assert.throws(
        () => guardIntra.resolveSafePath('junction-escape\\new-write.txt'),
        (err: unknown) => err instanceof WorkspaceBoundaryError && err.code === 'symlink_escapes_workspace'
      );
    } finally {
      rmSync(baseDir, { recursive: true, force: true });
    }
  });

  it('PROBE-03 [EXP-03 | SEC-001, REPO-004]: Windows Credential Manager write, list, and delete lifecycle via cmdkey.exe', () => {
    assert.equal(
      process.platform,
      'win32',
      `Windows Credential Manager unavailable on "${process.platform}".`
    );

    const targetName = `ZuroCodePhase0Probe_${randomBytes(6).toString('hex')}`;
    const ephemeralSecret = `probe_${randomBytes(16).toString('hex')}`;

    try {
      execFileSync(
        'cmdkey.exe',
        [`/generic:${targetName}`, '/user:zuro-phase0', `/pass:${ephemeralSecret}`],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      );

      const listOut = execFileSync('cmdkey.exe', [`/list:${targetName}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      });
      assert.ok(listOut.includes(targetName), 'Target entry was not persisted in Windows Credential Manager.');
      assert.equal(listOut.includes(ephemeralSecret), false, 'cmdkey /list unexpectedly exposed raw secret.');
    } finally {
      try {
        execFileSync('cmdkey.exe', [`/delete:${targetName}`], { stdio: 'ignore' });
      } catch {
        // Ignore cleanup failure if write never succeeded
      }
    }
  });

  it('PROBE-07 [EXP-04 | ARCH-002, DATA-001]: SQLite WAL persistence, VACUUM INTO backup, and NTFS handle-lock restore in %LOCALAPPDATA%', () => {
    assert.equal(
      process.platform,
      'win32',
      `Windows %LOCALAPPDATA% NTFS file-lock verification requires win32; current platform is "${process.platform}".`
    );

    const localAppData = process.env.LOCALAPPDATA;
    assert.ok(localAppData && existsSync(localAppData), 'LOCALAPPDATA directory is not available.');

    const testRoot = mkdtempSync(path.join(localAppData, 'ZuroCodePhase0Sqlite-'));
    try {
      const dbPath = path.join(testRoot, 'session.sqlite');
      const backupPath = path.join(testRoot, 'session-backup.sqlite');

      const store = new SqliteSessionStore(dbPath);
      store.applyMigrations();
      store.createWorkspace('ws-win', testRoot, new Date().toISOString());
      store.createConversation('conv-win', 'ws-win', 'NTFS Lock Test', new Date().toISOString());
      store.appendMessage('m1', 'conv-win', 'user', 'Before NTFS backup', new Date().toISOString());

      const backupReport = store.createVerifiedBackup(backupPath);
      assert.equal(backupReport.ok, true);

      store.appendMessage('m2', 'conv-win', 'assistant', 'After NTFS backup', new Date().toISOString());
      store.close();

      store.restoreFromVerifiedBackup(backupPath);
      assert.equal(store.listMessages('conv-win').length, 1);
      store.close();
    } finally {
      rmSync(testRoot, { recursive: true, force: true });
    }
  });

  it('PROBE-08 [EXP-07 | GIT-001]: Git for Windows CRLF (core.autocrlf=true) and longpaths (>260 chars) workflow', () => {
    assert.equal(
      process.platform,
      'win32',
      `Git for Windows CRLF and MAX_PATH verification requires win32; current platform is "${process.platform}".`
    );

    const repoDir = mkdtempSync(path.join(tmpdir(), 'zuro-win-git-'));
    try {
      execFileSync('git', ['init', '-b', 'main', repoDir], { stdio: 'ignore' });
      execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'winprobe@zuro.local']);
      execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Zuro Win Probe']);
      execFileSync('git', ['-C', repoDir, 'config', 'core.autocrlf', 'true']);
      execFileSync('git', ['-C', repoDir, 'config', 'core.longpaths', 'true']);

      const deepRelDir = path.join(
        'packages',
        'deeply_nested_windows_longpath_segment_alpha_00000000001',
        'deeply_nested_windows_longpath_segment_beta_00000000002',
        'deeply_nested_windows_longpath_segment_gamma_00000000003',
        'deeply_nested_windows_longpath_segment_delta_00000000004'
      );
      mkdirSync(path.join(repoDir, deepRelDir), { recursive: true });
      const deepRelFile = path.join(deepRelDir, 'module_under_long_windows_path_check.ts');
      const fullPath = path.join(repoDir, deepRelFile);
      assert.ok(fullPath.length > 260, `Expected full path > 260 chars, got ${fullPath.length}`);

      writeFileSync(fullPath, 'export const line1 = 1;\r\nexport const line2 = 2;\r\n', 'utf8');

      const git = new LocalGitWorkflowController(repoDir);
      const initSha = git.stageAndCommitApprovedFiles([deepRelFile], 'Initial longpath CRLF file');
      assert.ok(initSha.length >= 7);

      git.createAndSwitchTaskBranch('zuro/win-crlf-check');
      writeFileSync(fullPath, 'export const line1 = 1;\r\nexport const line2 = 3;\r\n', 'utf8');

      const diff = git.getUnifiedDiff({ relativePaths: [deepRelFile] });
      assert.equal(diff.includes('-export const line1 = 1;'), false, 'Unchanged line1 falsely flagged by CRLF churn.');
      assert.ok(diff.includes('+export const line2 = 3;'));

      const commit2 = git.stageAndCommitApprovedFiles([deepRelFile], 'Modify line2 only');
      git.revertCommitNonDestructively(commit2);
      assert.equal(git.hasUncommittedChanges(), false);
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });
});
