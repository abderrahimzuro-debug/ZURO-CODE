import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  EphemeralMemoryVault,
  scanStagedGitChanges,
  SecretLeakError,
  SecretRedactor
} from './secret-guard.ts';

describe('EXP-03: Secret Vault Handle Model & 4-Sink Leak Prevention (Logs, SQLite, Git, Crash Reports)', () => {
  let tempDir = '';
  // Runtime-generated synthetic values so zero static credential-like strings exist in source control
  const synthGeminiKey = `AIzaSy${randomBytes(18).toString('base64url')}`;
  const synthGroqKey = `gsk_${randomBytes(20).toString('hex')}`;
  const synthCustomKey = `custom_unprefixed_${randomBytes(16).toString('hex')}`;

  before(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'zuro-exp03-'));
  });

  after(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('stores secrets behind opaque vault:// handles and redacts Sink 1 (structured & text logs)', () => {
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);

    const meta = vault.storeSecret('custom-provider', 'primary', synthCustomKey);
    assert.equal(meta.handle, 'vault://zuro/custom-provider/primary');
    assert.equal(JSON.stringify(meta).includes(synthCustomKey), false);

    const structuredLog = redactor.redactStructured({
      event: 'provider_request_failed',
      url: `https://example.invalid/v1/generate?key=${synthGeminiKey}`,
      headers: {
        Authorization: `Bearer ${synthGroqKey}`,
        'x-goog-api-key': synthGeminiKey
      },
      detail: `Upstream rejected custom credential ${encodeURIComponent(synthCustomKey)}`
    });

    const serialized = JSON.stringify(structuredLog);
    assert.equal(serialized.includes(synthGeminiKey), false);
    assert.equal(serialized.includes(synthGroqKey), false);
    assert.equal(serialized.includes(synthCustomKey), false);
    assert.equal(serialized.includes(encodeURIComponent(synthCustomKey)), false);
    assert.ok(serialized.includes('[REDACTED_SECRET]'));
  });

  it('protects Sink 2 (SQLite): rejects raw secrets on write and verifies zero secret bytes on disk', () => {
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);
    const meta = vault.storeSecret('gemini', 'default', synthGeminiKey);

    const dbPath = path.join(tempDir, 'session-state.sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE provider_profiles (
        id TEXT PRIMARY KEY,
        vault_ref TEXT NOT NULL,
        notes TEXT NOT NULL
      );
    `);

    // 1. Direct apiKey field must be blocked
    assert.throws(
      () =>
        redactor.assertSafeForSqlite({
          id: 'gemini',
          apiKey: synthGeminiKey
        }),
      (err: unknown) => err instanceof SecretLeakError && err.sink === 'sqlite'
    );

    // 2. Secret embedded inside free-text notes must be blocked
    assert.throws(
      () =>
        redactor.assertSafeForSqlite({
          id: 'gemini',
          vault_ref: meta.handle,
          notes: `My key is ${synthGeminiKey}`
        }),
      (err: unknown) => err instanceof SecretLeakError && err.sink === 'sqlite'
    );

    // 3. Valid vault handle write succeeds
    const safeRecord = {
      id: 'gemini',
      vault_ref: meta.handle,
      notes: redactor.redactText(`Configured profile; redacted sample: ${synthGeminiKey}`)
    };
    redactor.assertSafeForSqlite(safeRecord);

    const stmt = db.prepare('INSERT INTO provider_profiles (id, vault_ref, notes) VALUES (?, ?, ?)');
    stmt.run(safeRecord.id, safeRecord.vault_ref, safeRecord.notes);
    db.close();

    // Binary byte scan of SQLite database file (and WAL/SHM if present)
    for (const candidate of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      if (existsSync(candidate)) {
        const rawBytes = readFileSync(candidate);
        assert.equal(
          rawBytes.includes(Buffer.from(synthGeminiKey, 'utf8')),
          false,
          `Secret leaked into raw SQLite file bytes: ${candidate}`
        );
      }
    }
  });

  it('protects Sink 3 (Git): detects staged .env/.sqlite files and staged secret literals before commit', () => {
    const redactor = new SecretRedactor();
    redactor.registerSecretValue(synthCustomKey);

    const repoDir = path.join(tempDir, 'git-sink-repo');
    execFileSync('git', ['init', repoDir], { stdio: 'ignore' });
    execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'test@zuro.local']);
    execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Zuro Test']);

    writeFileSync(path.join(repoDir, '.env.local'), 'PORT=3000\n', 'utf8');
    writeFileSync(path.join(repoDir, 'config.ts'), `export const token = "${synthCustomKey}";\n`, 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', '-f', '.env.local', 'config.ts']);

    const scan = scanStagedGitChanges(repoDir, redactor);
    assert.equal(scan.clean, false);
    assert.ok(scan.violations.some((v) => v.includes('.env.local')));
    assert.ok(scan.violations.some((v) => v.includes('staged Git diff')));

    // Unstage bad files, stage clean code + .env.example
    execFileSync('git', ['-C', repoDir, 'reset']);
    writeFileSync(path.join(repoDir, '.env.example'), 'GEMINI_API_KEY=\n', 'utf8');
    writeFileSync(path.join(repoDir, 'clean.ts'), 'export const ready = true;\n', 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', '.env.example', 'clean.ts']);

    const cleanScan = scanStagedGitChanges(repoDir, redactor);
    assert.equal(cleanScan.clean, true, `Unexpected violations: ${cleanScan.violations.join('; ')}`);
  });

  it('protects Sink 4 (Crash Reports): strips secrets from Error messages, stack traces, URLs, and headers', () => {
    const redactor = new SecretRedactor();
    redactor.registerSecretValue(synthCustomKey);

    const boom = new Error(
      `HTTP 401 from https://generativelanguage.googleapis.com/v1beta/models?key=${synthGeminiKey} using ${synthCustomKey}`
    );

    const crashJson = redactor.serializeSafeCrashReport(boom, {
      authorization: `Bearer ${synthGroqKey}`,
      base64Leak: Buffer.from(synthCustomKey, 'utf8').toString('base64')
    });

    assert.equal(crashJson.includes(synthGeminiKey), false);
    assert.equal(crashJson.includes(synthGroqKey), false);
    assert.equal(crashJson.includes(synthCustomKey), false);
    assert.equal(crashJson.includes(Buffer.from(synthCustomKey, 'utf8').toString('base64')), false);
    assert.ok(crashJson.includes('[REDACTED_SECRET]'));
  });
});
