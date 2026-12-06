import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import type { SecretRedactor } from '../security/secret-vault.ts';
import type { WorkspaceBoundaryGuard } from '../security/workspace-guard.ts';

const FORBIDDEN_COMMAND_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /(?:^|[;&|]\s*)sudo\b/i, reason: 'Privileged sudo execution is forbidden.' },
  { pattern: /(?:^|[;&|]\s*)su\b/i, reason: 'Privileged su execution is forbidden.' },
  { pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+\/(?:\s|$)/i, reason: 'Destructive root removal is forbidden.' },
  { pattern: /\b(?:mkfs|fdisk|parted|dd\s+if=)\b/i, reason: 'Disk-formatting commands are forbidden.' },
  { pattern: /\b(?:shutdown|reboot|poweroff|halt)\b/i, reason: 'System power commands are forbidden.' },
  { pattern: /:\(\)\s*\{/, reason: 'Fork-bomb shell patterns are forbidden.' }
];

const MAX_OUTPUT_CHARS = 32_000;

export interface ValidatedCommandProposal {
  command: string;
  canonicalCwd: string;
  relativeCwd: string;
}

export function validateSafeCommandProposal(
  guard: WorkspaceBoundaryGuard,
  rawCommand: string,
  relativeCwd = '.'
): ValidatedCommandProposal {
  const command = rawCommand.trim();
  if (command.length === 0) {
    throw new Error('Command cannot be empty.');
  }
  if (command.length > 2000) {
    throw new Error('Command exceeds 2,000 character safety limit.');
  }
  for (const rule of FORBIDDEN_COMMAND_PATTERNS) {
    if (rule.pattern.test(command)) {
      throw new Error(`Command blocked by safety policy: ${rule.reason}`);
    }
  }

  const canonicalCwd = guard.resolveSafePath(relativeCwd);
  const st = statSync(canonicalCwd);
  if (!st.isDirectory()) {
    throw new Error(`Working directory "${relativeCwd}" is not a directory.`);
  }

  return {
    command,
    canonicalCwd,
    relativeCwd: guard.toRelativePosix(canonicalCwd) || '.'
  };
}

export interface CommandRunOutcome {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  cancelled: boolean;
  timedOut: boolean;
}

function buildSanitizedCommandEnv(): NodeJS.ProcessEnv {
  const allowedKeys = [
    'PATH',
    'HOME',
    'USERPROFILE',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'TERM',
    'SYSTEMROOT',
    'COMSPEC',
    'PATHEXT'
  ];
  const cleanEnv: NodeJS.ProcessEnv = {
    CI: '1',
    GIT_TERMINAL_PROMPT: '0'
  };
  for (const key of allowedKeys) {
    const val = process.env[key];
    if (val !== undefined) {
      cleanEnv[key] = val;
    }
  }
  return cleanEnv;
}

export class GuardedCommandRunner {
  private readonly activeProcesses = new Map<string, { proc: ChildProcess; markCancelled: () => void }>();

  async runApprovedCommand(params: {
    executionId: string;
    command: string;
    canonicalCwd: string;
    redactor: SecretRedactor;
    timeoutMs?: number;
  }): Promise<CommandRunOutcome> {
    const timeoutMs = params.timeoutMs ?? 30_000;
    const shellBin = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const shellArgs = process.platform === 'win32' ? ['/d', '/s', '/c', params.command] : ['-c', params.command];

    return new Promise<CommandRunOutcome>((resolve) => {
      let stdout = '';
      let stderr = '';
      let cancelled = false;
      let timedOut = false;

      const proc = spawn(shellBin, shellArgs, {
        cwd: params.canonicalCwd,
        env: buildSanitizedCommandEnv(),
        stdio: ['ignore', 'pipe', 'pipe']
      });

      const markCancelled = (): void => {
        cancelled = true;
        try {
          proc.kill('SIGTERM');
          setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              // Ignore already-exited process
            }
          }, 800).unref();
        } catch {
          // Ignore
        }
      };

      this.activeProcesses.set(params.executionId, { proc, markCancelled });

      const timer = setTimeout(() => {
        timedOut = true;
        markCancelled();
      }, timeoutMs);

      proc.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length < MAX_OUTPUT_CHARS) {
          stdout += chunk.toString('utf8').slice(0, MAX_OUTPUT_CHARS - stdout.length);
        }
      });

      proc.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_OUTPUT_CHARS) {
          stderr += chunk.toString('utf8').slice(0, MAX_OUTPUT_CHARS - stderr.length);
        }
      });

      proc.on('error', (err) => {
        clearTimeout(timer);
        this.activeProcesses.delete(params.executionId);
        resolve({
          exitCode: -1,
          stdout: params.redactor.redactText(stdout),
          stderr: params.redactor.redactText(`${stderr}\n${err.message}`.trim()),
          cancelled,
          timedOut
        });
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        this.activeProcesses.delete(params.executionId);
        resolve({
          exitCode: code,
          stdout: params.redactor.redactText(stdout),
          stderr: params.redactor.redactText(
            timedOut ? `${stderr}\n[Command timed out after ${timeoutMs}ms]`.trim() : stderr
          ),
          cancelled,
          timedOut
        });
      });
    });
  }

  cancel(executionId: string): boolean {
    const entry = this.activeProcesses.get(executionId);
    if (!entry) return false;
    entry.markCancelled();
    return true;
  }
}
