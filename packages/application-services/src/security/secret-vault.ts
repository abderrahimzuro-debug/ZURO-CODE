import { createHash } from 'node:crypto';
import type { ProviderId } from '@zuro-code/core';

export class SecretLeakError extends Error {
  readonly sink: 'sqlite' | 'vault' | 'prompt';

  constructor(sink: 'sqlite' | 'vault' | 'prompt', message: string) {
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

const SENSITIVE_OBJECT_KEY_RE =
  /^(api[-_]?key|raw[-_]?api[-_]?key|authorization|x-goog-api-key|access[-_]?token|refresh[-_]?token|client[-_]?secret|password|secret)$/i;

export class SecretRedactor {
  private readonly registeredLiterals = new Set<string>();

  registerSecretValue(rawSecret: string): void {
    const trimmed = rawSecret.trim();
    if (trimmed.length >= 6) {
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

  assertSafeForSqlite(record: Record<string, unknown>): void {
    for (const [key, val] of Object.entries(record)) {
      if (SENSITIVE_OBJECT_KEY_RE.test(key)) {
        throw new SecretLeakError(
          'sqlite',
          `Forbidden secret property "${key}" blocked before SQLite write.`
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
}

export interface StagedSecretEntry {
  providerId: ProviderId;
  fingerprintPrefix: string;
  updatedAtIso: string;
}

/**
 * Phase 1A Backend Process-Memory Secret Store.
 * Keys live exclusively in Node.js process RAM for the active runtime session and vanish on exit.
 * Windows Credential Manager integration is deferred to Phase 1B (`isOsBacked = false`).
 */
export class EphemeralProcessMemoryVault {
  readonly backendName = 'ephemeral_process_memory' as const;
  readonly isOsBacked = false as const;

  private readonly entries = new Map<
    ProviderId,
    { rawSecret: string; fingerprintPrefix: string; updatedAtIso: string }
  >();
  private readonly redactor: SecretRedactor;

  constructor(redactor: SecretRedactor) {
    this.redactor = redactor;
  }

  stageSecret(providerId: ProviderId, rawSecret: string): StagedSecretEntry {
    const trimmed = rawSecret.trim();
    if (trimmed.length < 8) {
      throw new SecretLeakError('vault', 'API key must be at least 8 non-whitespace characters.');
    }
    this.redactor.registerSecretValue(trimmed);
    const fingerprintPrefix = createHash('sha256').update(trimmed, 'utf8').digest('hex').slice(0, 8);
    const updatedAtIso = new Date().toISOString();
    this.entries.set(providerId, {
      rawSecret: trimmed,
      fingerprintPrefix,
      updatedAtIso
    });
    return {
      providerId,
      fingerprintPrefix,
      updatedAtIso
    };
  }

  hasSecret(providerId: ProviderId): boolean {
    return this.entries.has(providerId);
  }

  getMetadata(providerId: ProviderId): StagedSecretEntry | null {
    const item = this.entries.get(providerId);
    if (!item) return null;
    return {
      providerId,
      fingerprintPrefix: item.fingerprintPrefix,
      updatedAtIso: item.updatedAtIso
    };
  }

  /**
   * Restricted accessor for outbound HTTPS provider adapters only.
   * Never expose to UI responses, SQLite, logs, prompts, or agent tools.
   */
  resolveSecretForProviderAdapterOnly(providerId: ProviderId): string | null {
    return this.entries.get(providerId)?.rawSecret ?? null;
  }

  clearSecret(providerId: ProviderId): boolean {
    return this.entries.delete(providerId);
  }
}
