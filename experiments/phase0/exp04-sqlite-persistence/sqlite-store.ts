import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export interface SqlMigration {
  version: number;
  name: string;
  sql: string;
}

export const PHASE0_SQL_MIGRATIONS: ReadonlyArray<SqlMigration> = [
  {
    version: 1,
    name: '001_workspaces_and_conversations',
    sql: `
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        root_path TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE conversations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;
    `
  },
  {
    version: 2,
    name: '002_tasks_and_provider_vault_refs',
    sql: `
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role_agent TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'blocked')),
        summary TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE provider_configs (
        provider_id TEXT PRIMARY KEY,
        vault_handle TEXT NOT NULL CHECK (vault_handle LIKE 'vault://%'),
        privacy_acknowledged INTEGER NOT NULL CHECK (privacy_acknowledged IN (0, 1)),
        updated_at TEXT NOT NULL
      ) STRICT;
    `
  }
];

function computeSqlChecksum(sql: string): string {
  return createHash('sha256').update(sql.trim(), 'utf8').digest('hex');
}

export interface IntegrityReport {
  ok: boolean;
  integrityCheck: string;
  foreignKeyViolations: number;
  journalMode: string;
}

export class SqliteSessionStore {
  readonly dbPath: string;
  private db: DatabaseSync | null = null;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.open();
  }

  get isOpen(): boolean {
    return this.db !== null;
  }

  open(): void {
    if (this.db) return;
    const conn = new DatabaseSync(this.dbPath, { enableForeignKeyConstraints: true });
    conn.exec('PRAGMA foreign_keys = ON;');
    conn.exec('PRAGMA journal_mode = WAL;');
    conn.exec('PRAGMA synchronous = NORMAL;');
    conn.exec('PRAGMA busy_timeout = 5000;');
    conn.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL
      ) STRICT;
    `);
    this.db = conn;
  }

  close(): void {
    if (!this.db) return;
    this.db.close();
    this.db = null;
  }

  private requireDb(): DatabaseSync {
    if (!this.db) {
      throw new Error('SQLite connection is closed.');
    }
    return this.db;
  }

  applyMigrations(migrations: ReadonlyArray<SqlMigration> = PHASE0_SQL_MIGRATIONS): number[] {
    const db = this.requireDb();
    const appliedRows = db
      .prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; name: string; checksum: string }>;

    const appliedByVersion = new Map(appliedRows.map((r) => [r.version, r]));
    const newlyApplied: number[] = [];

    const sorted = [...migrations].sort((a, b) => a.version - b.version);
    for (const mig of sorted) {
      const checksum = computeSqlChecksum(mig.sql);
      const existing = appliedByVersion.get(mig.version);
      if (existing) {
        if (existing.checksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch at version ${mig.version} ("${mig.name}"): expected ${existing.checksum}, got ${checksum}.`
          );
        }
        continue;
      }

      db.exec('BEGIN IMMEDIATE TRANSACTION;');
      try {
        db.exec(mig.sql);
        db.prepare(
          'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)'
        ).run(mig.version, mig.name, checksum, new Date().toISOString());
        db.exec('COMMIT;');
        newlyApplied.push(mig.version);
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }

    return newlyApplied;
  }

  getSchemaVersion(): number {
    const db = this.requireDb();
    const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS max_v FROM schema_migrations').get() as {
      max_v: number;
    };
    return row.max_v;
  }

  verifyIntegrity(): IntegrityReport {
    const db = this.requireDb();
    const integrityRow = db.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
    const fkRows = db.prepare('PRAGMA foreign_key_check;').all();
    const journalRow = db.prepare('PRAGMA journal_mode;').get() as { journal_mode: string };

    return {
      ok: integrityRow.integrity_check === 'ok' && fkRows.length === 0,
      integrityCheck: integrityRow.integrity_check,
      foreignKeyViolations: fkRows.length,
      journalMode: journalRow.journal_mode
    };
  }

  createWorkspace(id: string, rootPath: string, createdAtIso: string): void {
    this.requireDb()
      .prepare('INSERT INTO workspaces (id, root_path, created_at) VALUES (?, ?, ?)')
      .run(id, rootPath, createdAtIso);
  }

  createConversation(id: string, workspaceId: string, title: string, createdAtIso: string): void {
    this.requireDb()
      .prepare('INSERT INTO conversations (id, workspace_id, title, created_at) VALUES (?, ?, ?, ?)')
      .run(id, workspaceId, title, createdAtIso);
  }

  appendMessage(
    id: string,
    conversationId: string,
    role: 'user' | 'assistant' | 'system' | 'tool',
    content: string,
    createdAtIso: string
  ): void {
    this.requireDb()
      .prepare('INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, conversationId, role, content, createdAtIso);
  }

  upsertProviderVaultRef(providerId: string, vaultHandle: string, privacyAcknowledged: boolean): void {
    this.requireDb()
      .prepare(
        `INSERT INTO provider_configs (provider_id, vault_handle, privacy_acknowledged, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           vault_handle = excluded.vault_handle,
           privacy_acknowledged = excluded.privacy_acknowledged,
           updated_at = excluded.updated_at`
      )
      .run(providerId, vaultHandle, privacyAcknowledged ? 1 : 0, new Date().toISOString());
  }

  listMessages(conversationId: string): Array<{ id: string; role: string; content: string }> {
    const rawRows = this.requireDb()
      .prepare('SELECT id, role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC')
      .all(conversationId) as Array<{ id: string; role: string; content: string }>;
    // node:sqlite returns null-prototype objects; normalize to plain objects for safe IPC/caller consumption
    return rawRows.map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content
    }));
  }

  /**
   * Creates a consistent hot single-file snapshot via SQLite VACUUM INTO even while WAL is active,
   * then opens the snapshot read-only to verify PRAGMA integrity_check === 'ok'.
   */
  createVerifiedBackup(backupFilePath: string): IntegrityReport {
    const db = this.requireDb();
    if (existsSync(backupFilePath)) {
      rmSync(backupFilePath, { force: true });
    }
    db.prepare('VACUUM INTO ?').run(backupFilePath);
    return verifyStandaloneBackupFile(backupFilePath);
  }

  /**
   * Restores from a verified backup file. Requires the live connection to be explicitly closed first
   * so Windows NTFS mandatory file locks on .sqlite / -wal / -shm are never violated.
   */
  restoreFromVerifiedBackup(backupFilePath: string): void {
    if (this.db !== null) {
      throw new Error(
        'Cannot replace live SQLite file while connection is open (Windows NTFS file-lock invariant). Call close() first.'
      );
    }

    const report = verifyStandaloneBackupFile(backupFilePath);
    if (!report.ok) {
      throw new Error(`Refusing to restore invalid or corrupted SQLite backup: ${report.integrityCheck}`);
    }

    for (const sidecar of [`${this.dbPath}-wal`, `${this.dbPath}-shm`]) {
      if (existsSync(sidecar)) {
        rmSync(sidecar, { force: true });
      }
    }
    copyFileSync(backupFilePath, this.dbPath);
    this.open();
  }
}

export function verifyStandaloneBackupFile(backupFilePath: string): IntegrityReport {
  let checkConn: DatabaseSync | null = null;
  try {
    checkConn = new DatabaseSync(backupFilePath, { readOnly: true, enableForeignKeyConstraints: true });
    const integrityRow = checkConn.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
    const fkRows = checkConn.prepare('PRAGMA foreign_key_check;').all();
    const journalRow = checkConn.prepare('PRAGMA journal_mode;').get() as { journal_mode: string };
    return {
      ok: integrityRow.integrity_check === 'ok' && fkRows.length === 0,
      integrityCheck: integrityRow.integrity_check,
      foreignKeyViolations: fkRows.length,
      journalMode: journalRow.journal_mode
    };
  } catch (err) {
    return {
      ok: false,
      integrityCheck: err instanceof Error ? err.message : String(err),
      foreignKeyViolations: -1,
      journalMode: 'unknown'
    };
  } finally {
    if (checkConn) {
      checkConn.close();
    }
  }
}
