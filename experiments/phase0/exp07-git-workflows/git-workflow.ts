import { execFileSync } from 'node:child_process';
import { WorkspaceBoundaryGuard } from '../exp02-workspace-boundaries/workspace-guard.ts';

export class GitWorkflowError extends Error {
  readonly code:
    | 'invalid_branch_name'
    | 'invalid_commit_sha'
    | 'dirty_working_tree'
    | 'empty_commit_message'
    | 'git_command_failed';

  constructor(code: GitWorkflowError['code'], message: string) {
    super(message);
    this.name = 'GitWorkflowError';
    this.code = code;
  }
}

const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;

export class LocalGitWorkflowController {
  private readonly repoRoot: string;
  private readonly boundaryGuard: WorkspaceBoundaryGuard;

  constructor(repoRoot: string) {
    this.boundaryGuard = new WorkspaceBoundaryGuard(repoRoot);
    this.repoRoot = this.boundaryGuard.canonicalRoot;
  }

  private runGit(args: ReadonlyArray<string>): string {
    try {
      return execFileSync('git', args, {
        cwd: this.repoRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      const stderr =
        err && typeof err === 'object' && 'stderr' in err ? String((err as { stderr: unknown }).stderr) : '';
      throw new GitWorkflowError(
        'git_command_failed',
        `git ${args[0] ?? ''} failed: ${stderr.trim() || (err instanceof Error ? err.message : String(err))}`
      );
    }
  }

  getCurrentBranch(): string {
    return this.runGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  }

  getHeadSha(): string {
    return this.runGit(['rev-parse', 'HEAD']).trim();
  }

  hasUncommittedChanges(): boolean {
    const porcelain = this.runGit(['status', '--porcelain']);
    return porcelain.trim().length > 0;
  }

  validateBranchName(branchName: string): void {
    if (!branchName || branchName.startsWith('-') || branchName.includes('..') || /\s/.test(branchName)) {
      throw new GitWorkflowError('invalid_branch_name', `Unsafe or invalid Git branch name: "${branchName}".`);
    }
    try {
      this.runGit(['check-ref-format', '--branch', branchName]);
    } catch {
      throw new GitWorkflowError('invalid_branch_name', `Branch name rejected by git check-ref-format: "${branchName}".`);
    }
  }

  createAndSwitchTaskBranch(branchName: string): string {
    this.validateBranchName(branchName);
    if (this.hasUncommittedChanges()) {
      throw new GitWorkflowError(
        'dirty_working_tree',
        'Refusing to switch branches while uncommitted changes exist in working tree.'
      );
    }
    this.runGit(['checkout', '-b', branchName]);
    return this.getCurrentBranch();
  }

  getUnifiedDiff(options: { staged?: boolean; relativePaths?: ReadonlyArray<string> } = {}): string {
    const args: string[] = ['diff'];
    if (options.staged) {
      args.push('--cached');
    }
    if (options.relativePaths && options.relativePaths.length > 0) {
      for (const rel of options.relativePaths) {
        this.boundaryGuard.resolveSafePath(rel);
      }
      args.push('--', ...options.relativePaths);
    }
    return this.runGit(args);
  }

  stageAndCommitApprovedFiles(relativePaths: ReadonlyArray<string>, message: string): string {
    const cleanMsg = message.trim();
    if (!cleanMsg) {
      throw new GitWorkflowError('empty_commit_message', 'Commit message must not be empty.');
    }
    if (relativePaths.length === 0) {
      throw new GitWorkflowError('git_command_failed', 'At least one approved file path must be specified.');
    }

    for (const rel of relativePaths) {
      if (rel.startsWith('-')) {
        throw new GitWorkflowError('git_command_failed', `Leading hyphen path rejected: "${rel}".`);
      }
      this.boundaryGuard.resolveSafePath(rel);
    }

    this.runGit(['add', '--', ...relativePaths]);
    this.runGit(['commit', '-m', cleanMsg]);
    return this.getHeadSha();
  }

  discardUncommittedTrackedFiles(relativePaths: ReadonlyArray<string>): void {
    for (const rel of relativePaths) {
      this.boundaryGuard.resolveSafePath(rel);
    }
    this.runGit(['checkout', 'HEAD', '--', ...relativePaths]);
  }

  revertCommitNonDestructively(commitSha: string): string {
    if (!COMMIT_SHA_RE.test(commitSha)) {
      throw new GitWorkflowError('invalid_commit_sha', `Invalid commit SHA: "${commitSha}".`);
    }
    if (this.hasUncommittedChanges()) {
      throw new GitWorkflowError(
        'dirty_working_tree',
        'Refusing to run git revert while dirty uncommitted changes exist in working tree.'
      );
    }
    this.runGit(['revert', '--no-edit', commitSha]);
    return this.getHeadSha();
  }
}
