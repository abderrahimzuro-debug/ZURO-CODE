import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export type VaultHandle = `vault://zuro/${string}/${string}`;

export interface SecretMetadata {
  handle: VaultHandle;
  providerId: string;
  accountLabel: string;
  fingerprintSha256Prefix: string;
  updatedAtIso: string;
}

export interface SecretVaultPort {
  readonly backendName: string;
  readonly isOsBacked: boolean;
  storeSecret(providerId: string, accountLabel: string, rawSecret: string): SecretMetadata;
  resolveSecretForAdapterOnly(handle: VaultHandle): string | null;
  deleteSecret(handle: VaultHandle): boolean;
}

export class SecretLeakError extends Error {
  readonly sink: 'sqlite' | 'git' | 'vault';

  constructor(sink: 'sqlite' | 'git' | 'vault', message: string) {
    super(message);
    this.name = 'SecretLeakError';
    this.sink = sink;
  }
}

const KNOWN_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgsk_[0-9A-Za-z]{20,}\b/g,
  /\bsk-or-v1-[0-9A-Za-z]{20,}\b/g,
  /\bsk-[0-9A-Za-z_-]{20,}\b/g,
  /\bgh[pousr]_[0-9A-Za-z]{20,}\b/g,
  /\bgithub_pat_[0-9A-Za-z_]{20,}\b/g,
  /(Bearer\s+)[0-9A-Za-z._~+/-]+=*/gi,
  /([?&](?:api_?key|key|token|access_token)=)[^&\s"'#]+/gi
];

const SENSITIVE_OBJECT_KEY_RE = /^(api[-_]?key|authorization|x-goog-api-key|access[-_]?token|refresh[-_]?token|client[-_]?secret|password|secret)$/i;

export class SecretRedactor {
  private readonly registeredLiterals = new Set<string>();

  registerSecretValue(rawSecret: string): void {
    const trimmed = rawSecret.trim();
    if (trimmed.length >= 8) {
      this.registeredLiterals.add(trimmed);
      this.registeredLiterals.add(encodeURIComponent(trimmed));
      this.registeredLiterals.add(Buffer.from(trimmed, 'utf8').toString('base64'));
    }
  }

  containsSecret(text: string): boolean {
    for (const literal of this.registeredLiterals) {
      if (text.includes(literal)) {
        return true;
      }
    }
    for (const pattern of KNOWN_SECRET_PATTERNS) {
      pattern.lastIndex = 0;
      if (pattern.test(text)) {
        return true;
      }
    }
    return false;
  }

  redactText(input: string): string {
    let out = input;

    for (const literal of this.registeredLiterals) {
      if (out.includes(literal)) {
        out = out.split(literal).join('[REDACTED_SECRET]');
      }
    }

    out = out.replace(/(Bearer\s+)[0-9A-Za-z._~+/-]+=*/gi, '$1[REDACTED_SECRET]');
    out = out.replace(/([?&](?:api_?key|key|token|access_token)=)[^&\s"'#]+/gi, '$1[REDACTED_SECRET]');

    for (const pattern of KNOWN_SECRET_PATTERNS.slice(0, 6)) {
      out = out.replace(pattern, '[REDACTED_SECRET]');
    }

    return out;
  }

  redactStructured(value: unknown, seen = new WeakSet<object>()): unknown {
    if (typeof value === 'string') {
      return this.redactText(value);
    }
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);

    if (Array.isArray(value)) {
      return value.map((item) => this.redactStructured(item, seen));
    }

    if (value instanceof Error) {
      const sanitizedError: Record<string, unknown> = {
        name: value.name,
        message: this.redactText(value.message),
        stack: value.stack ? this.redactText(value.stack) : undefined
      };
      for (const [k, v] of Object.entries(value as unknown as Record<string, unknown>)) {
        sanitizedError[k] = SENSITIVE_OBJECT_KEY_RE.test(k) ? '[REDACTED_SECRET]' : this.redactStructured(v, seen);
      }
      return sanitizedError;
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_OBJECT_KEY_RE.test(k)) {
        out[k] = '[REDACTED_SECRET]';
      } else {
        out[k] = this.redactStructured(v, seen);
      }
    }
    return out;
  }

  /**
   * Sink 2 Guard: Asserts a payload destined for SQLite contains neither sensitive key fields
   * nor raw secret substrings (only vault:// handles are permitted).
   */
  assertSafeForSqlite(record: Record<string, unknown>): void {
    for (const [key, val] of Object.entries(record)) {
      if (SENSITIVE_OBJECT_KEY_RE.test(key)) {
        throw new SecretLeakError(
          'sqlite',
          `Forbidden secret column/property "${key}" blocked before SQLite write; store a vault:// handle instead.`
        );
      }
      if (typeof val === 'string' && this.containsSecret(val)) {
        throw new SecretLeakError(
          'sqlite',
          `Raw secret value detected in field "${key}" before SQLite write.`
        );
      }
    }
  }

  /**
   * Sink 4 Guard: Produces a sanitized diagnostic/crash report JSON string.
   */
  serializeSafeCrashReport(err: unknown, context: Record<string, unknown> = {}): string {
    const payload = {
      timestampIso: new Date().toISOString(),
      error: this.redactStructured(err),
      context: this.redactStructured(context)
    };
    return JSON.stringify(payload);
  }
}

/**
 * Isolated in-memory test vault implementing SecretVaultPort while registering values
 * with SecretRedactor. Explicitly marked isOsBacked = false (Windows Credential Manager pending).
 */
export class EphemeralMemoryVault implements SecretVaultPort {
  readonly backendName = 'ephemeral-in-memory-test-vault';
  readonly isOsBacked = false;
  private readonly secrets = new Map<VaultHandle, string>();
  private readonly redactor: SecretRedactor;

  constructor(redactor: SecretRedactor) {
    this.redactor = redactor;
  }

  storeSecret(providerId: string, accountLabel: string, rawSecret: string): SecretMetadata {
    const trimmed = rawSecret.trim();
    if (trimmed.length < 8) {
      throw new SecretLeakError('vault', 'Secret must be at least 8 characters.');
    }
    const handle: VaultHandle = `vault://zuro/${providerId}/${accountLabel}`;
    this.secrets.set(handle, trimmed);
    this.redactor.registerSecretValue(trimmed);
    const fingerprint = createHash('sha256').update(trimmed).digest('hex').slice(0, 12);

    return {
      handle,
      providerId,
      accountLabel,
      fingerprintSha256Prefix: fingerprint,
      updatedAtIso: new Date().toISOString()
    };
  }

  resolveSecretForAdapterOnly(handle: VaultHandle): string | null {
    return this.secrets.get(handle) ?? null;
  }

  deleteSecret(handle: VaultHandle): boolean {
    return this.secrets.delete(handle);
  }
}

const FORBIDDEN_GIT_FILE_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:^|\/)\.env(?:\..+)?$/i,
  /\.(?:pem|key|p12|pfx|sqlite|sqlite3|db)$/i,
  /(?:^|\/)(?:secrets|credentials|\.zuro|\.conversations)\//i
];

export interface GitSecretScanResult {
  clean: boolean;
  violations: string[];
}

/**
 * Sink 3 Guard: Audits staged files and staged diff in a Git repository before commit.
 */
export function scanStagedGitChanges(repoDir: string, redactor: SecretRedactor): GitSecretScanResult {
  const violations: string[] = [];

  const stagedFilesRaw = execFileSync('git', ['diff', '--cached', '--name-only'], {
    cwd: repoDir,
    encoding: 'utf8'
  });

  const stagedFiles = stagedFilesRaw
    .split('\n')
    .map((f) => f.trim())
    .filter((f) => f.length > 0 && !/\.env\.example$/i.test(f));

  for (const file of stagedFiles) {
    for (const forbidden of FORBIDDEN_GIT_FILE_PATTERNS) {
      if (forbidden.test(file)) {
        violations.push(`Forbidden sensitive or local-state file staged in Git: "${file}".`);
      }
    }
  }

  const stagedDiff = execFileSync('git', ['diff', '--cached', '--unified=0'], {
    cwd: repoDir,
    encoding: 'utf8'
  });

  const addedLines = stagedDiff
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'));

  for (const line of addedLines) {
    if (redactor.containsSecret(line)) {
      violations.push('Secret pattern or registered vault credential detected in staged Git diff.');
      break;
    }
  }

  return { clean: violations.length === 0, violations };
}
