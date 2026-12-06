import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  PHASE0_SQL_MIGRATIONS,
  SqliteSessionStore,
  type SqlMigration
} from './sqlite-store.ts';

describe('EXP-04: SQLite Persistence, Atomic Migrations, Checksums & Hot Backup/Restore', () => {
  let tempDir = '';

  before(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'zuro-exp04-'));
  });

  after(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('enables WAL & foreign keys, applies migrations idempotently, and persists across close/reopen', () => {
    const dbPath = path.join(tempDir, 'persistence.sqlite');
    const store = new SqliteSessionStore(dbPath);

    const appliedFirst = store.applyMigrations();
    assert.deepEqual(appliedFirst, [1, 2]);
    assert.equal(store.getSchemaVersion(), 2);

    // Re-running migrations must be a no-op
    const appliedSecond = store.applyMigrations();
    assert.deepEqual(appliedSecond, []);

    const integrity = store.verifyIntegrity();
    assert.equal(integrity.ok, true);
    assert.equal(integrity.journalMode.toLowerCase(), 'wal');

    store.createWorkspace('ws-1', 'C:\\Projects\\Demo', '2026-12-06T12:00:00Z');
    store.createConversation('conv-1', 'ws-1', 'Architecture planning', '2026-12-06T12:01:00Z');
    store.appendMessage('msg-1', 'conv-1', 'user', 'Analyze module graph', '2026-12-06T12:02:00Z');
    store.upsertProviderVaultRef('gemini', 'vault://zuro/gemini/default', true);

    // Foreign key constraint must reject orphan conversation
    assert.throws(() => {
      store.createConversation('conv-orphan', 'nonexistent-ws', 'Orphan', '2026-12-06T12:03:00Z');
    });

    // CHECK constraint must reject non-vault string in provider_configs
    assert.throws(() => {
      store.upsertProviderVaultRef('groq', 'plaintext-not-allowed', true);
    });

    store.close();

    // Reopen from disk and verify exact data durability
    const reopened = new SqliteSessionStore(dbPath);
    assert.equal(reopened.getSchemaVersion(), 2);
    const msgs = reopened.listMessages('conv-1');
    assert.deepEqual(msgs, [{ id: 'msg-1', role: 'user', content: 'Analyze module graph' }]);
    reopened.close();
  });

  it('rolls back failed migrations atomically and detects tampered migration checksums', () => {
    const dbPath = path.join(tempDir, 'rollback-mig.sqlite');
    const store = new SqliteSessionStore(dbPath);
    store.applyMigrations();

    const faultyMigration: SqlMigration = {
      version: 3,
      name: '003_broken_partial_migration',
      sql: `
        CREATE TABLE should_not_survive_rollback (id TEXT PRIMARY KEY) STRICT;
        INSERT INTO nonexistent_table_causes_abort VALUES ('boom');
      `
    };

    assert.throws(() => {
      store.applyMigrations([...PHASE0_SQL_MIGRATIONS, faultyMigration]);
    });

    // Version remains 2 and partial DDL inside failed transaction was rolled back!
    assert.equal(store.getSchemaVersion(), 2);

    // Tampering an already-applied migration SQL must throw checksum mismatch
    const tamperedV1: SqlMigration = {
      version: 1,
      name: '001_workspaces_and_conversations',
      sql: 'CREATE TABLE workspaces (id TEXT PRIMARY KEY) STRICT;'
    };
    assert.throws(
      () => store.applyMigrations([tamperedV1]),
      /Migration checksum mismatch/
    );

    store.close();
  });

  it('creates verified hot backup under WAL, enforces close-before-restore lock rule, and rejects corrupted backups', () => {
    const dbPath = path.join(tempDir, 'primary.sqlite');
    const goodBackupPath = path.join(tempDir, 'backup-good.sqlite');
    const corruptBackupPath = path.join(tempDir, 'backup-corrupt.sqlite');

    const store = new SqliteSessionStore(dbPath);
    store.applyMigrations();
    store.createWorkspace('ws-prod', 'C:\\Projects\\Alpha', '2026-12-06T15:00:00Z');
    store.createConversation('conv-prod', 'ws-prod', 'Backup verification', '2026-12-06T15:01:00Z');
    store.appendMessage('msg-a', 'conv-prod', 'user', 'Before backup snapshot', '2026-12-06T15:02:00Z');

    const backupReport = store.createVerifiedBackup(goodBackupPath);
    assert.equal(backupReport.ok, true);

    // Mutate primary DB after backup
    store.appendMessage('msg-b', 'conv-prod', 'assistant', 'Added after backup', '2026-12-06T15:05:00Z');
    assert.equal(store.listMessages('conv-prod').length, 2);

    // Attempting restore while connection is still open must throw (Windows NTFS lock safety)
    assert.throws(
      () => store.restoreFromVerifiedBackup(goodBackupPath),
      /Windows NTFS file-lock invariant/
    );

    store.close();

    // Corrupt backup file must be rejected before overwriting primary DB
    writeFileSync(corruptBackupPath, 'NOT_A_VALID_SQLITE3_HEADER_CORRUPT_PAYLOAD', 'utf8');
    assert.throws(
      () => store.restoreFromVerifiedBackup(corruptBackupPath),
      /Refusing to restore invalid or corrupted SQLite backup/
    );

    // Restore from verified good backup and verify exact pre-mutation state
    store.restoreFromVerifiedBackup(goodBackupPath);
    assert.equal(store.isOpen, true);
    assert.equal(store.verifyIntegrity().ok, true);
    const restoredMessages = store.listMessages('conv-prod');
    assert.deepEqual(restoredMessages, [
      { id: 'msg-a', role: 'user', content: 'Before backup snapshot' }
    ]);

    store.close();
  });
});
