import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  PROVIDER_CATALOG,
  type AgentTaskRecord,
  type AgentTaskStatus,
  type AppSettingsSnapshot,
  type ChatMessageRecord,
  type ConversationSummary,
  type FileWriteAutonomyMode,
  type ProviderId,
  type ReasoningLevel,
  type TaskAutonomyPolicy,
  type TaskTimelineEvent,
  type ThemeMode,
  type TimelineEventKind,
  type TokenUsageMetrics,
  type ToolCallInvocation,
  type UiLocale,
  type UnifiedDiffPreview,
  type WorkspaceRecord
} from '@zuro-code/core';
import type { SecretRedactor } from '../security/secret-vault.ts';

interface SqlMigration {
  version: number;
  name: string;
  sql: string;
}

const PHASE1A_MIGRATIONS: ReadonlyArray<SqlMigration> = [
  {
    version: 1,
    name: '001_phase1a_core_tables',
    sql: `
      CREATE TABLE app_settings (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        theme_mode TEXT NOT NULL CHECK (theme_mode IN ('dark', 'light', 'system')),
        locale TEXT NOT NULL CHECK (locale IN ('en', 'ar')),
        local_only_mode INTEGER NOT NULL CHECK (local_only_mode IN (0, 1)),
        active_provider_id TEXT NOT NULL CHECK (active_provider_id IN ('gemini', 'groq')),
        reasoning_level TEXT NOT NULL CHECK (reasoning_level IN ('auto', 'fast', 'medium', 'high', 'extra_high')),
        default_file_write_autonomy TEXT NOT NULL CHECK (default_file_write_autonomy IN ('ask_always', 'allow_for_task')),
        active_workspace_id TEXT,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE provider_preferences (
        provider_id TEXT PRIMARY KEY CHECK (provider_id IN ('gemini', 'groq')),
        privacy_acknowledged INTEGER NOT NULL CHECK (privacy_acknowledged IN (0, 1)),
        selected_model_id TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL UNIQUE,
        opened_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE conversations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
        content TEXT NOT NULL,
        tool_calls_json TEXT NOT NULL,
        tool_call_id TEXT,
        tool_name TEXT,
        usage_json TEXT,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE agent_tasks (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        prompt TEXT NOT NULL,
        provider_id TEXT NOT NULL CHECK (provider_id IN ('gemini', 'groq')),
        model_id TEXT NOT NULL,
        reasoning_level TEXT NOT NULL,
        autonomy_policy_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running', 'awaiting_approval', 'completed', 'failed', 'cancelled')),
        final_response TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE task_timeline_events (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT,
        diff_json TEXT,
        created_at TEXT NOT NULL
      ) STRICT;
    `
  }
];

function computeChecksum(sql: string): string {
  return createHash('sha256').update(sql.trim(), 'utf8').digest('hex');
}

export interface StoredProviderPreference {
  providerId: ProviderId;
  privacyAcknowledged: boolean;
  selectedModelId: string;
}

export class SqliteStateStore {
  readonly dbPath: string;
  private db: DatabaseSync | null = null;
  private readonly redactor: SecretRedactor;

  constructor(dbPath: string, redactor: SecretRedactor) {
    this.dbPath = dbPath;
    this.redactor = redactor;
    mkdirSync(path.dirname(dbPath), { recursive: true });
    this.open();
    this.applyMigrations();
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
      throw new Error('SQLite state store connection is closed.');
    }
    return this.db;
  }

  private applyMigrations(): void {
    const db = this.requireDb();
    const applied = db
      .prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; name: string; checksum: string }>;
    const byVersion = new Map(applied.map((row) => [row.version, row]));

    for (const mig of PHASE1A_MIGRATIONS) {
      const checksum = computeChecksum(mig.sql);
      const existing = byVersion.get(mig.version);
      if (existing) {
        if (existing.checksum !== checksum) {
          throw new Error(`SQLite migration checksum mismatch at v${mig.version} (${mig.name}).`);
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
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  getSettings(): AppSettingsSnapshot & { activeWorkspaceId: string | null } {
    const db = this.requireDb();
    const row = db
      .prepare(
        `SELECT theme_mode, locale, local_only_mode, active_provider_id, reasoning_level,
                default_file_write_autonomy, active_workspace_id
         FROM app_settings WHERE singleton_id = 1`
      )
      .get() as
      | {
          theme_mode: ThemeMode;
          locale: UiLocale;
          local_only_mode: number;
          active_provider_id: ProviderId;
          reasoning_level: ReasoningLevel;
          default_file_write_autonomy: FileWriteAutonomyMode;
          active_workspace_id: string | null;
        }
      | undefined;

    if (!row) {
      return {
        themeMode: 'dark',
        locale: 'en',
        localOnlyMode: false,
        activeProviderId: 'gemini',
        reasoningLevel: 'auto',
        defaultFileWriteAutonomy: 'ask_always',
        activeWorkspaceId: null
      };
    }

    return {
      themeMode: row.theme_mode,
      locale: row.locale,
      localOnlyMode: row.local_only_mode === 1,
      activeProviderId: row.active_provider_id,
      reasoningLevel: row.reasoning_level,
      defaultFileWriteAutonomy: row.default_file_write_autonomy,
      activeWorkspaceId: row.active_workspace_id
    };
  }

  saveSettings(
    patch: Partial<AppSettingsSnapshot> & { activeWorkspaceId?: string | null }
  ): AppSettingsSnapshot & { activeWorkspaceId: string | null } {
    const current = this.getSettings();
    const next = {
      themeMode: patch.themeMode ?? current.themeMode,
      locale: patch.locale ?? current.locale,
      localOnlyMode: patch.localOnlyMode ?? current.localOnlyMode,
      activeProviderId: patch.activeProviderId ?? current.activeProviderId,
      reasoningLevel: patch.reasoningLevel ?? current.reasoningLevel,
      defaultFileWriteAutonomy: patch.defaultFileWriteAutonomy ?? current.defaultFileWriteAutonomy,
      activeWorkspaceId:
        patch.activeWorkspaceId !== undefined ? patch.activeWorkspaceId : current.activeWorkspaceId
    };

    this.requireDb()
      .prepare(
        `INSERT INTO app_settings (
           singleton_id, theme_mode, locale, local_only_mode, active_provider_id,
           reasoning_level, default_file_write_autonomy, active_workspace_id, updated_at
         ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(singleton_id) DO UPDATE SET
           theme_mode = excluded.theme_mode,
           locale = excluded.locale,
           local_only_mode = excluded.local_only_mode,
           active_provider_id = excluded.active_provider_id,
           reasoning_level = excluded.reasoning_level,
           default_file_write_autonomy = excluded.default_file_write_autonomy,
           active_workspace_id = excluded.active_workspace_id,
           updated_at = excluded.updated_at`
      )
      .run(
        next.themeMode,
        next.locale,
        next.localOnlyMode ? 1 : 0,
        next.activeProviderId,
        next.reasoningLevel,
        next.defaultFileWriteAutonomy,
        next.activeWorkspaceId,
        new Date().toISOString()
      );

    return next;
  }

  getProviderPreference(providerId: ProviderId): StoredProviderPreference {
    const row = this.requireDb()
      .prepare(
        'SELECT provider_id, privacy_acknowledged, selected_model_id FROM provider_preferences WHERE provider_id = ?'
      )
      .get(providerId) as
      | { provider_id: ProviderId; privacy_acknowledged: number; selected_model_id: string }
      | undefined;

    if (!row) {
      return {
        providerId,
        privacyAcknowledged: false,
        selectedModelId: PROVIDER_CATALOG[providerId].defaultModelId
      };
    }

    return {
      providerId: row.provider_id,
      privacyAcknowledged: row.privacy_acknowledged === 1,
      selectedModelId: row.selected_model_id
    };
  }

  saveProviderPreference(
    providerId: ProviderId,
    prefs: { privacyAcknowledged?: boolean; selectedModelId?: string }
  ): StoredProviderPreference {
    const current = this.getProviderPreference(providerId);
    const next: StoredProviderPreference = {
      providerId,
      privacyAcknowledged: prefs.privacyAcknowledged ?? current.privacyAcknowledged,
      selectedModelId: (prefs.selectedModelId ?? current.selectedModelId).trim() || current.selectedModelId
    };

    this.redactor.assertSafeForSqlite({
      providerId: next.providerId,
      selectedModelId: next.selectedModelId
    });

    this.requireDb()
      .prepare(
        `INSERT INTO provider_preferences (provider_id, privacy_acknowledged, selected_model_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           privacy_acknowledged = excluded.privacy_acknowledged,
           selected_model_id = excluded.selected_model_id,
           updated_at = excluded.updated_at`
      )
      .run(next.providerId, next.privacyAcknowledged ? 1 : 0, next.selectedModelId, new Date().toISOString());

    return next;
  }

  upsertWorkspace(id: string, name: string, rootPath: string): Omit<WorkspaceRecord, 'gitBranch'> {
    const now = new Date().toISOString();
    const db = this.requireDb();
    const existing = db
      .prepare('SELECT id, name, root_path FROM workspaces WHERE root_path = ?')
      .get(rootPath) as { id: string; name: string; root_path: string } | undefined;

    const effectiveId = existing?.id ?? id;
    db.prepare(
      `INSERT INTO workspaces (id, name, root_path, opened_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(root_path) DO UPDATE SET
         name = excluded.name,
         opened_at = excluded.opened_at`
    ).run(effectiveId, name, rootPath, now);

    return {
      id: effectiveId,
      name,
      rootPath,
      openedAtIso: now
    };
  }

  getWorkspaceById(id: string): Omit<WorkspaceRecord, 'gitBranch'> | null {
    const row = this.requireDb()
      .prepare('SELECT id, name, root_path, opened_at FROM workspaces WHERE id = ?')
      .get(id) as { id: string; name: string; root_path: string; opened_at: string } | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      rootPath: row.root_path,
      openedAtIso: row.opened_at
    };
  }

  listWorkspaces(): Array<Omit<WorkspaceRecord, 'gitBranch'>> {
    const rows = this.requireDb()
      .prepare('SELECT id, name, root_path, opened_at FROM workspaces ORDER BY opened_at DESC')
      .all() as Array<{ id: string; name: string; root_path: string; opened_at: string }>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      rootPath: row.root_path,
      openedAtIso: row.opened_at
    }));
  }

  createConversation(id: string, workspaceId: string, title: string): ConversationSummary {
    const safeTitle = this.redactor.redactText(title).slice(0, 120);
    this.redactor.assertSafeForSqlite({ id, workspaceId, title: safeTitle });
    const now = new Date().toISOString();
    this.requireDb()
      .prepare('INSERT INTO conversations (id, workspace_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, workspaceId, safeTitle, now, now);
    return {
      id,
      workspaceId,
      title: safeTitle,
      createdAtIso: now,
      updatedAtIso: now
    };
  }

  getConversationById(id: string): ConversationSummary | null {
    const row = this.requireDb()
      .prepare('SELECT id, workspace_id, title, created_at, updated_at FROM conversations WHERE id = ?')
      .get(id) as
      | { id: string; workspace_id: string; title: string; created_at: string; updated_at: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      createdAtIso: row.created_at,
      updatedAtIso: row.updated_at
    };
  }

  listConversations(workspaceId: string): ConversationSummary[] {
    const rows = this.requireDb()
      .prepare(
        'SELECT id, workspace_id, title, created_at, updated_at FROM conversations WHERE workspace_id = ? ORDER BY updated_at DESC'
      )
      .all(workspaceId) as Array<{
      id: string;
      workspace_id: string;
      title: string;
      created_at: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      createdAtIso: row.created_at,
      updatedAtIso: row.updated_at
    }));
  }

  appendMessage(msg: ChatMessageRecord): ChatMessageRecord {
    const safeContent = this.redactor.redactText(msg.content);
    const safeToolCallsJson = this.redactor.redactText(JSON.stringify(msg.toolCalls));
    const safeUsageJson = msg.usage ? JSON.stringify(msg.usage) : null;

    this.redactor.assertSafeForSqlite({
      content: safeContent,
      toolCallsJson: safeToolCallsJson
    });

    const db = this.requireDb();
    db.prepare(
      `INSERT INTO messages (
         id, conversation_id, role, content, tool_calls_json, tool_call_id, tool_name, usage_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      msg.id,
      msg.conversationId,
      msg.role,
      safeContent,
      safeToolCallsJson,
      msg.toolCallId,
      msg.toolName,
      safeUsageJson,
      msg.createdAtIso
    );

    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(msg.createdAtIso, msg.conversationId);

    return {
      ...msg,
      content: safeContent
    };
  }

  listMessages(conversationId: string): ChatMessageRecord[] {
    const rows = this.requireDb()
      .prepare(
        `SELECT id, conversation_id, role, content, tool_calls_json, tool_call_id, tool_name, usage_json, created_at
         FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`
      )
      .all(conversationId) as Array<{
      id: string;
      conversation_id: string;
      role: 'user' | 'assistant' | 'tool';
      content: string;
      tool_calls_json: string;
      tool_call_id: string | null;
      tool_name: string | null;
      usage_json: string | null;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      conversationId: row.conversation_id,
      role: row.role,
      content: row.content,
      toolCalls: JSON.parse(row.tool_calls_json) as ToolCallInvocation[],
      toolCallId: row.tool_call_id,
      toolName: row.tool_name,
      usage: row.usage_json ? (JSON.parse(row.usage_json) as TokenUsageMetrics) : null,
      createdAtIso: row.created_at
    }));
  }

  insertTask(task: Omit<AgentTaskRecord, 'timeline'>): void {
    const safePrompt = this.redactor.redactText(task.prompt);
    const autonomyJson = JSON.stringify(task.autonomyPolicy);
    this.redactor.assertSafeForSqlite({ prompt: safePrompt, autonomyJson });

    this.requireDb()
      .prepare(
        `INSERT INTO agent_tasks (
           id, conversation_id, workspace_id, prompt, provider_id, model_id, reasoning_level,
           autonomy_policy_json, status, final_response, error_message, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        task.id,
        task.conversationId,
        task.workspaceId,
        safePrompt,
        task.providerId,
        task.modelId,
        task.reasoningLevel,
        autonomyJson,
        task.status,
        task.finalResponse ? this.redactor.redactText(task.finalResponse) : null,
        task.errorMessage ? this.redactor.redactText(task.errorMessage) : null,
        task.createdAtIso,
        task.updatedAtIso
      );
  }

  updateTaskStatus(
    taskId: string,
    status: AgentTaskStatus,
    fields: { finalResponse?: string | null; errorMessage?: string | null } = {}
  ): void {
    const now = new Date().toISOString();
    const safeFinal =
      fields.finalResponse !== undefined
        ? fields.finalResponse !== null
          ? this.redactor.redactText(fields.finalResponse)
          : null
        : undefined;
    const safeErr =
      fields.errorMessage !== undefined
        ? fields.errorMessage !== null
          ? this.redactor.redactText(fields.errorMessage)
          : null
        : undefined;

    const db = this.requireDb();
    const existing = db
      .prepare('SELECT final_response, error_message FROM agent_tasks WHERE id = ?')
      .get(taskId) as { final_response: string | null; error_message: string | null } | undefined;
    if (!existing) return;

    db.prepare(
      `UPDATE agent_tasks
       SET status = ?, final_response = ?, error_message = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      status,
      safeFinal !== undefined ? safeFinal : existing.final_response,
      safeErr !== undefined ? safeErr : existing.error_message,
      now,
      taskId
    );
  }

  appendTimelineEvent(event: TaskTimelineEvent): TaskTimelineEvent {
    const safeTitle = this.redactor.redactText(event.title);
    const safeDetail = event.detail ? this.redactor.redactText(event.detail) : null;
    const diffJson = event.diffPreview ? this.redactor.redactText(JSON.stringify(event.diffPreview)) : null;

    this.redactor.assertSafeForSqlite({
      title: safeTitle,
      detail: safeDetail ?? ''
    });

    this.requireDb()
      .prepare(
        `INSERT INTO task_timeline_events (id, task_id, seq, kind, title, detail, diff_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(event.id, event.taskId, event.seq, event.kind, safeTitle, safeDetail, diffJson, event.createdAtIso);

    return {
      ...event,
      title: safeTitle,
      detail: safeDetail
    };
  }

  getTaskById(taskId: string): AgentTaskRecord | null {
    const db = this.requireDb();
    const row = db
      .prepare(
        `SELECT id, conversation_id, workspace_id, prompt, provider_id, model_id, reasoning_level,
                autonomy_policy_json, status, final_response, error_message, created_at, updated_at
         FROM agent_tasks WHERE id = ?`
      )
      .get(taskId) as
      | {
          id: string;
          conversation_id: string;
          workspace_id: string;
          prompt: string;
          provider_id: ProviderId;
          model_id: string;
          reasoning_level: ReasoningLevel;
          autonomy_policy_json: string;
          status: AgentTaskStatus;
          final_response: string | null;
          error_message: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return this.hydrateTaskRow(row);
  }

  listTasksForConversation(conversationId: string): AgentTaskRecord[] {
    const rows = this.requireDb()
      .prepare(
        `SELECT id, conversation_id, workspace_id, prompt, provider_id, model_id, reasoning_level,
                autonomy_policy_json, status, final_response, error_message, created_at, updated_at
         FROM agent_tasks WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`
      )
      .all(conversationId) as Array<{
      id: string;
      conversation_id: string;
      workspace_id: string;
      prompt: string;
      provider_id: ProviderId;
      model_id: string;
      reasoning_level: ReasoningLevel;
      autonomy_policy_json: string;
      status: AgentTaskStatus;
      final_response: string | null;
      error_message: string | null;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => this.hydrateTaskRow(row));
  }

  private hydrateTaskRow(row: {
    id: string;
    conversation_id: string;
    workspace_id: string;
    prompt: string;
    provider_id: ProviderId;
    model_id: string;
    reasoning_level: ReasoningLevel;
    autonomy_policy_json: string;
    status: AgentTaskStatus;
    final_response: string | null;
    error_message: string | null;
    created_at: string;
    updated_at: string;
  }): AgentTaskRecord {
    const events = this.requireDb()
      .prepare(
        `SELECT id, task_id, seq, kind, title, detail, diff_json, created_at
         FROM task_timeline_events WHERE task_id = ? ORDER BY seq ASC`
      )
      .all(row.id) as Array<{
      id: string;
      task_id: string;
      seq: number;
      kind: TimelineEventKind;
      title: string;
      detail: string | null;
      diff_json: string | null;
      created_at: string;
    }>;

    return {
      id: row.id,
      conversationId: row.conversation_id,
      workspaceId: row.workspace_id,
      prompt: row.prompt,
      providerId: row.provider_id,
      modelId: row.model_id,
      reasoningLevel: row.reasoning_level,
      autonomyPolicy: JSON.parse(row.autonomy_policy_json) as TaskAutonomyPolicy,
      status: row.status,
      finalResponse: row.final_response,
      errorMessage: row.error_message,
      createdAtIso: row.created_at,
      updatedAtIso: row.updated_at,
      timeline: events.map((ev) => ({
        id: ev.id,
        taskId: ev.task_id,
        seq: ev.seq,
        kind: ev.kind,
        title: ev.title,
        detail: ev.detail,
        diffPreview: ev.diff_json ? (JSON.parse(ev.diff_json) as UnifiedDiffPreview) : null,
        createdAtIso: ev.created_at
      }))
    };
  }
}
