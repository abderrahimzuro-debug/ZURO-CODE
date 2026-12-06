import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitWorkflowError, LocalGitWorkflowController } from './git-workflow.ts';

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

describe('EXP-07: Local Git Branch, Diff, Scoped Commit, Dirty-Tree Guard & Rollback Workflows', () => {
  let repoDir = '';

  before(() => {
    repoDir = mkdtempSync(path.join(tmpdir(), 'zuro-exp07-git-'));
    execFileSync('git', ['init', '-b', 'main', repoDir], { stdio: 'ignore' });
    execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'dev@zuro.local']);
    execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Zuro Developer']);

    writeFileSync(path.join(repoDir, 'app.ts'), 'export const version = 1;\n', 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', 'app.ts']);
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'Initial commit'], { stdio: 'ignore' });
  });

  after(() => {
    if (repoDir) {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('rejects CLI option-injection branch names and dirty-tree branch switches', () => {
    const git = new LocalGitWorkflowController(repoDir);
    assert.equal(git.getCurrentBranch(), 'main');

    for (const unsafeBranch of ['--upload-pack=evil', '-f', 'bad..name', 'space in name']) {
      assert.throws(
        () => git.createAndSwitchTaskBranch(unsafeBranch),
        (err: unknown) => err instanceof GitWorkflowError && err.code === 'invalid_branch_name'
      );
    }

    // Dirty the working tree and verify branch switch refuses to clobber work
    writeFileSync(path.join(repoDir, 'app.ts'), 'export const version = 999;\n', 'utf8');
    assert.throws(
      () => git.createAndSwitchTaskBranch('agent/arena/test-slice'),
      (err: unknown) => err instanceof GitWorkflowError && err.code === 'dirty_working_tree'
    );

    // Discard uncommitted edit and verify clean restore
    git.discardUncommittedTrackedFiles(['app.ts']);
    assert.equal(git.hasUncommittedChanges(), false);
    assert.equal(readFileSync(path.join(repoDir, 'app.ts'), 'utf8'), 'export const version = 1;\n');
  });

  it('creates task branch, inspects unified diff, commits approved files, and rolls back byte-identically via git revert', () => {
    const git = new LocalGitWorkflowController(repoDir);
    const appFile = path.join(repoDir, 'app.ts');
    const baselineHash = sha256File(appFile);

    const activeBranch = git.createAndSwitchTaskBranch('zuro/task-refactor');
    assert.equal(activeBranch, 'zuro/task-refactor');

    // Agent modifies file
    writeFileSync(appFile, 'export const version = 2;\nexport const addedFeature = true;\n', 'utf8');

    // Human reviews unified diff before staging
    const diffText = git.getUnifiedDiff({ relativePaths: ['app.ts'] });
    assert.ok(diffText.includes('-export const version = 1;'));
    assert.ok(diffText.includes('+export const version = 2;'));
    assert.ok(diffText.includes('+export const addedFeature = true;'));

    // Commit approved file
    const taskCommitSha = git.stageAndCommitApprovedFiles(['app.ts'], 'Update version to 2');
    assert.equal(git.hasUncommittedChanges(), false);
    assert.notEqual(sha256File(appFile), baselineHash);

    // Non-destructive rollback via git revert preserves history while restoring exact file bytes
    const revertSha = git.revertCommitNonDestructively(taskCommitSha);
    assert.notEqual(revertSha, taskCommitSha);
    assert.equal(git.hasUncommittedChanges(), false);
    assert.equal(sha256File(appFile), baselineHash);
  });
});
