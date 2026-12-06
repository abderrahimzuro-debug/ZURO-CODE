import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PROVIDER_CATALOG,
  NormalizedProviderError,
  emptyQuotaSnapshot,
  type AgentTaskRecord,
  type AppSettingsSnapshot,
  type ApprovalRecord,
  type BootstrapStateSnapshot,
  type ChatMessageRecord,
  type CommandExecutionRecord,
  type DirectoryBrowseResult,
  type DirectoryBrowserEntry,
  type PrivacyRuntimePolicy,
  type ProviderConnectionStatus,
  type ProviderErrorCode,
  type ProviderId,
  type ProviderQuotaSnapshot,
  type ProviderStateSnapshot,
  type StartAgentTaskInput,
  type TaskAutonomyPolicy,
  type TaskTimelineEvent,
  type TimelineEventKind,
  type UnifiedDiffPreview,
  type WorkspaceFileContent,
  type WorkspaceFileNode,
  type WorkspaceRecord,
  type WorkspaceSearchMatch,
  type ZuroHostRuntimePort
} from '@zuro-code/core';
import {
  GeminiRestAdapter,
  GroqRestAdapter,
  type ProviderRuntimeAdapter
} from '../providers/provider-adapters.ts';
import { EphemeralProcessMemoryVault, SecretRedactor } from '../security/secret-vault.ts';
import {
  WorkspaceBoundaryGuard,
  assertSafeWorkspaceRootCandidate
} from '../security/workspace-guard.ts';
import { SqliteStateStore } from '../storage/sqlite-state-store.ts';
import { GuardedCommandRunner, validateSafeCommandProposal } from '../tools/command-runner.ts';
import {
  WORKSPACE_SCOPED_TOOL_DEFINITIONS,
  WorkspaceToolsService,
  type PreparedFileMutation
} from '../tools/workspace-tools.ts';

const MAX_AGENT_TURNS = 10;

interface LiveProviderTelemetry {
  status: ProviderConnectionStatus;
  lastValidatedAtIso: string | null;
  lastValidatedModel: string | null;
  lastLatencyMs: number | null;
  lastErrorMessage: string | null;
  lastErrorCode: ProviderErrorCode | null;
  quota: ProviderQuotaSnapshot;
}

interface PendingApprovalInternal {
  record: ApprovalRecord;
  resolveDecision: (decision: 'approved' | 'rejected') => void;
}

export interface ZuroRuntimeServiceOptions {
  dataDir: string;
  defaultBrowseDir?: string;
  geminiBaseUrl?: string;
  groqBaseUrl?: string;
}

function detectGitBranchSafe(workspaceRoot: string): string | null {
  try {
    if (!existsSync(path.join(workspaceRoot, '.git'))) {
      return null;
    }
    const out = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: workspaceRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000
    }).trim();
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

function validateNewProjectFolderName(rawName: string): string {
  const name = rawName.trim();
  if (name.length === 0 || name.length > 100) {
    throw new Error('Project folder name must be between 1 and 100 characters.');
  }
  if (name === '.' || name === '..' || /[\\/:*?"<>|\x00-\x1f]/.test(name)) {
    throw new Error('Project folder name contains invalid path characters.');
  }
  if (name.endsWith('.') || name.endsWith(' ')) {
    throw new Error('Project folder name cannot end with a dot or space.');
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)) {
    throw new Error('Project folder name cannot use a Windows reserved device name.');
  }
  return name;
}

export class ZuroRuntimeService implements ZuroHostRuntimePort {
  readonly dataDir: string;
  readonly redactor: SecretRedactor;
  readonly vault: EphemeralProcessMemoryVault;
  readonly store: SqliteStateStore;
  private readonly defaultBrowseDir: string;
  private readonly adapters: Record<ProviderId, ProviderRuntimeAdapter>;
  private readonly commandRunner = new GuardedCommandRunner();

  private readonly providerTelemetry: Record<ProviderId, LiveProviderTelemetry> = {
    gemini: {
      status: 'NOT_CONFIGURED',
      lastValidatedAtIso: null,
      lastValidatedModel: null,
      lastLatencyMs: null,
      lastErrorMessage: null,
      lastErrorCode: null,
      quota: emptyQuotaSnapshot()
    },
    groq: {
      status: 'NOT_CONFIGURED',
      lastValidatedAtIso: null,
      lastValidatedModel: null,
      lastLatencyMs: null,
      lastErrorMessage: null,
      lastErrorCode: null,
      quota: emptyQuotaSnapshot()
    }
  };

  private readonly pendingApprovals = new Map<string, PendingApprovalInternal>();
  private readonly approvalHistory: ApprovalRecord[] = [];
  private readonly recentDiffs: UnifiedDiffPreview[] = [];
  private readonly commandExecutions = new Map<string, CommandExecutionRecord>();
  private readonly activeTaskControllers = new Map<string, AbortController>();
  private readonly activeTaskPromises = new Map<string, Promise<void>>();
  private readonly timelineCounters = new Map<string, number>();

  constructor(options: ZuroRuntimeServiceOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.defaultBrowseDir = options.defaultBrowseDir ? path.resolve(options.defaultBrowseDir) : os.homedir();
    this.redactor = new SecretRedactor();
    this.vault = new EphemeralProcessMemoryVault(this.redactor);
    this.store = new SqliteStateStore(path.join(this.dataDir, 'zuro-phase1a.sqlite'), this.redactor);

    const geminiOpts: { vault: EphemeralProcessMemoryVault; redactor: SecretRedactor; baseUrl?: string } = {
      vault: this.vault,
      redactor: this.redactor
    };
    if (options.geminiBaseUrl !== undefined) {
      geminiOpts.baseUrl = options.geminiBaseUrl;
    }

    const groqOpts: { vault: EphemeralProcessMemoryVault; redactor: SecretRedactor; baseUrl?: string } = {
      vault: this.vault,
      redactor: this.redactor
    };
    if (options.groqBaseUrl !== undefined) {
      groqOpts.baseUrl = options.groqBaseUrl;
    }

    this.adapters = {
      gemini: new GeminiRestAdapter(geminiOpts),
      groq: new GroqRestAdapter(groqOpts)
    };
  }

  close(): void {
    for (const controller of this.activeTaskControllers.values()) {
      controller.abort();
    }
    this.store.close();
  }

  async waitForTaskIdle(taskId: string): Promise<AgentTaskRecord | null> {
    const running = this.activeTaskPromises.get(taskId);
    if (running) {
      await running;
    }
    return this.store.getTaskById(taskId);
  }

  private buildProviderSnapshot(providerId: ProviderId): ProviderStateSnapshot {
    const catalog = PROVIDER_CATALOG[providerId];
    const pref = this.store.getProviderPreference(providerId);
    const staged = this.vault.getMetadata(providerId);
    const telemetry = this.providerTelemetry[providerId];

    const effectiveStatus: ProviderConnectionStatus = staged ? telemetry.status : 'NOT_CONFIGURED';

    return {
      providerId,
      displayName: catalog.displayName,
      status: effectiveStatus,
      hasSessionKey: staged !== null,
      keyFingerprintPrefix: staged?.fingerprintPrefix ?? null,
      secretPersistence: 'ephemeral_process_memory',
      privacyAcknowledged: pref.privacyAcknowledged,
      selectedModelId: pref.selectedModelId,
      lastValidatedAtIso: telemetry.lastValidatedAtIso,
      lastValidatedModel: telemetry.lastValidatedModel,
      lastLatencyMs: telemetry.lastLatencyMs,
      lastErrorMessage: telemetry.lastErrorMessage,
      lastErrorCode: telemetry.lastErrorCode,
      quota: telemetry.quota
    };
  }

  private getToolsForWorkspaceId(workspaceId: string): {
    workspace: WorkspaceRecord;
    tools: WorkspaceToolsService;
  } {
    const stored = this.store.getWorkspaceById(workspaceId);
    if (!stored) {
      throw new Error(`Workspace "${workspaceId}" not found.`);
    }
    if (!existsSync(stored.rootPath)) {
      throw new Error(`Workspace directory "${stored.rootPath}" no longer exists on disk.`);
    }
    const guard = new WorkspaceBoundaryGuard(stored.rootPath);
    return {
      workspace: {
        ...stored,
        rootPath: guard.canonicalRoot,
        gitBranch: detectGitBranchSafe(guard.canonicalRoot)
      },
      tools: new WorkspaceToolsService(guard)
    };
  }

  private pushRecentDiff(diff: UnifiedDiffPreview): void {
    this.recentDiffs.unshift(diff);
    if (this.recentDiffs.length > 30) {
      this.recentDiffs.pop();
    }
  }

  async getBootstrapState(conversationId?: string | null): Promise<BootstrapStateSnapshot> {
    const rawSettings = this.store.getSettings();
    const storedWorkspaces = this.store.listWorkspaces();

    const validRecentWorkspaces: WorkspaceRecord[] = [];
    for (const ws of storedWorkspaces) {
      if (existsSync(ws.rootPath)) {
        validRecentWorkspaces.push({
          ...ws,
          gitBranch: detectGitBranchSafe(ws.rootPath)
        });
      }
    }

    let activeWorkspace: WorkspaceRecord | null = null;
    let workspaceFiles: ReadonlyArray<WorkspaceFileNode> = [];
    if (rawSettings.activeWorkspaceId) {
      const match = validRecentWorkspaces.find((w) => w.id === rawSettings.activeWorkspaceId) ?? null;
      if (match) {
        try {
          const guard = new WorkspaceBoundaryGuard(match.rootPath);
          const tools = new WorkspaceToolsService(guard);
          activeWorkspace = match;
          workspaceFiles = tools.listWorkspaceTree();
        } catch {
          activeWorkspace = null;
        }
      }
    }

    const conversations = activeWorkspace ? this.store.listConversations(activeWorkspace.id) : [];
    const effectiveConvId =
      conversationId && conversations.some((c) => c.id === conversationId)
        ? conversationId
        : (conversations[0]?.id ?? null);

    const messages = effectiveConvId ? this.store.listMessages(effectiveConvId) : [];
    const tasks = effectiveConvId ? this.store.listTasksForConversation(effectiveConvId) : [];

    const activeWorkspaceApprovals = activeWorkspace
      ? [
          ...Array.from(this.pendingApprovals.values()).map((p) => p.record),
          ...this.approvalHistory
        ].filter((a) => a.workspaceId === activeWorkspace.id)
      : [];

    const activeCommands = activeWorkspace
      ? Array.from(this.commandExecutions.values())
          .filter((c) => c.workspaceId === activeWorkspace.id)
          .sort((a, b) => b.startedAtIso.localeCompare(a.startedAtIso))
      : [];

    return {
      runtime: {
        runtimeKind: 'local_node_dev_host',
        platform: process.platform,
        nodeVersion: process.version,
        secretStorageBackend: 'ephemeral_process_memory',
        windowsPackagingStatus: 'deferred_phase_1b'
      },
      settings: {
        themeMode: rawSettings.themeMode,
        locale: rawSettings.locale,
        localOnlyMode: rawSettings.localOnlyMode,
        activeProviderId: rawSettings.activeProviderId,
        reasoningLevel: rawSettings.reasoningLevel,
        defaultFileWriteAutonomy: rawSettings.defaultFileWriteAutonomy
      },
      providers: {
        gemini: this.buildProviderSnapshot('gemini'),
        groq: this.buildProviderSnapshot('groq')
      },
      recentWorkspaces: validRecentWorkspaces,
      activeWorkspace,
      workspaceFiles,
      conversations,
      activeConversationId: effectiveConvId,
      messages,
      tasks,
      pendingApprovals: activeWorkspaceApprovals,
      recentDiffs: [...this.recentDiffs],
      commandExecutions: activeCommands
    };
  }

  async updateSettings(patch: Partial<AppSettingsSnapshot>): Promise<AppSettingsSnapshot> {
    const saved = this.store.saveSettings(patch);
    return {
      themeMode: saved.themeMode,
      locale: saved.locale,
      localOnlyMode: saved.localOnlyMode,
      activeProviderId: saved.activeProviderId,
      reasoningLevel: saved.reasoningLevel,
      defaultFileWriteAutonomy: saved.defaultFileWriteAutonomy
    };
  }

  async browseDirectories(dirPath?: string): Promise<DirectoryBrowseResult> {
    const targetRaw = dirPath && dirPath.trim().length > 0 ? dirPath.trim() : this.defaultBrowseDir;
    const resolved = path.resolve(targetRaw);
    if (!existsSync(resolved) || !lstatSync(resolved).isDirectory()) {
      throw new Error(`Directory does not exist: "${targetRaw}"`);
    }

    const entries = readdirSync(resolved, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const directories: DirectoryBrowserEntry[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(resolved, entry.name);
      try {
        const lst = lstatSync(full);
        if (lst.isDirectory() && !lst.isSymbolicLink()) {
          directories.push({
            name: entry.name,
            fullPath: full
          });
        }
      } catch {
        // Skip unreadable entries cleanly
      }
    }

    const parsed = path.parse(resolved);
    const parentPath = resolved === parsed.root ? null : path.dirname(resolved);

    return {
      currentPath: resolved,
      parentPath,
      directories
    };
  }

  async openWorkspace(folderPath: string): Promise<{
    workspace: WorkspaceRecord;
    files: ReadonlyArray<WorkspaceFileNode>;
  }> {
    const guard = new WorkspaceBoundaryGuard(folderPath);
    const folderName = path.basename(guard.canonicalRoot) || guard.canonicalRoot;
    const stored = this.store.upsertWorkspace(randomUUID(), folderName, guard.canonicalRoot);
    this.store.saveSettings({ activeWorkspaceId: stored.id });

    const tools = new WorkspaceToolsService(guard);
    return {
      workspace: {
        ...stored,
        gitBranch: detectGitBranchSafe(guard.canonicalRoot)
      },
      files: tools.listWorkspaceTree()
    };
  }

  async createProject(
    parentDirPath: string,
    folderName: string
  ): Promise<{
    workspace: WorkspaceRecord;
    files: ReadonlyArray<WorkspaceFileNode>;
  }> {
    const canonicalParent = assertSafeWorkspaceRootCandidate(parentDirPath);
    const cleanName = validateNewProjectFolderName(folderName);
    const newProjectPath = path.join(canonicalParent, cleanName);

    if (existsSync(newProjectPath)) {
      throw new Error(`Target path already exists: "${newProjectPath}". Choose a new folder name or use Open Folder.`);
    }

    mkdirSync(newProjectPath, { recursive: false });
    return this.openWorkspace(newProjectPath);
  }

  async listWorkspaceFiles(workspaceId: string): Promise<ReadonlyArray<WorkspaceFileNode>> {
    const { tools } = this.getToolsForWorkspaceId(workspaceId);
    return tools.listWorkspaceTree();
  }

  async readWorkspaceFile(workspaceId: string, relativePath: string): Promise<WorkspaceFileContent> {
    const { tools } = this.getToolsForWorkspaceId(workspaceId);
    return tools.readFileContent(relativePath);
  }

  async saveWorkspaceFile(
    workspaceId: string,
    relativePath: string,
    content: string
  ): Promise<{ file: WorkspaceFileContent; diff: UnifiedDiffPreview }> {
    const { tools } = this.getToolsForWorkspaceId(workspaceId);
    const mutation = tools.prepareWriteFile(relativePath, content);
    const applied = mutation.applyOnDisk();
    if (!applied.file) {
      throw new Error('Failed to read saved file after write.');
    }
    this.pushRecentDiff(mutation.diffPreview);
    return {
      file: applied.file,
      diff: mutation.diffPreview
    };
  }

  async createWorkspaceFile(
    workspaceId: string,
    relativePath: string,
    content: string
  ): Promise<{ file: WorkspaceFileContent; diff: UnifiedDiffPreview }> {
    const { tools } = this.getToolsForWorkspaceId(workspaceId);
    const mutation = tools.prepareCreateFile(relativePath, content);
    const applied = mutation.applyOnDisk();
    if (!applied.file) {
      throw new Error('Failed to verify newly created file on disk.');
    }
    this.pushRecentDiff(mutation.diffPreview);
    return {
      file: applied.file,
      diff: mutation.diffPreview
    };
  }

  async deleteWorkspaceFile(
    workspaceId: string,
    relativePath: string
  ): Promise<{ diff: UnifiedDiffPreview }> {
    const { tools } = this.getToolsForWorkspaceId(workspaceId);
    const mutation = tools.prepareDeleteFile(relativePath);
    mutation.applyOnDisk();
    this.pushRecentDiff(mutation.diffPreview);
    return { diff: mutation.diffPreview };
  }

  async searchWorkspaceFiles(
    workspaceId: string,
    query: string
  ): Promise<ReadonlyArray<WorkspaceSearchMatch>> {
    const { tools } = this.getToolsForWorkspaceId(workspaceId);
    return tools.searchFiles(query);
  }

  async stageProviderKey(providerId: ProviderId, rawApiKey: string): Promise<ProviderStateSnapshot> {
    this.vault.stageSecret(providerId, rawApiKey);
    // Staging a key NEVER marks the provider CONNECTED; real HTTPS validation is required.
    this.providerTelemetry[providerId] = {
      status: 'NOT_CONFIGURED',
      lastValidatedAtIso: null,
      lastValidatedModel: null,
      lastLatencyMs: null,
      lastErrorMessage: null,
      lastErrorCode: null,
      quota: emptyQuotaSnapshot()
    };
    return this.buildProviderSnapshot(providerId);
  }

  async clearProviderKey(providerId: ProviderId): Promise<ProviderStateSnapshot> {
    this.vault.clearSecret(providerId);
    this.providerTelemetry[providerId] = {
      status: 'NOT_CONFIGURED',
      lastValidatedAtIso: null,
      lastValidatedModel: null,
      lastLatencyMs: null,
      lastErrorMessage: null,
      lastErrorCode: null,
      quota: emptyQuotaSnapshot()
    };
    return this.buildProviderSnapshot(providerId);
  }

  async setProviderPreferences(
    providerId: ProviderId,
    prefs: { privacyAcknowledged?: boolean; selectedModelId?: string }
  ): Promise<ProviderStateSnapshot> {
    this.store.saveProviderPreference(providerId, prefs);
    return this.buildProviderSnapshot(providerId);
  }

  async validateProviderConnection(
    providerId: ProviderId,
    modelId?: string
  ): Promise<ProviderStateSnapshot> {
    if (!this.vault.hasSecret(providerId)) {
      this.providerTelemetry[providerId] = {
        status: 'NOT_CONFIGURED',
        lastValidatedAtIso: null,
        lastValidatedModel: null,
        lastLatencyMs: null,
        lastErrorMessage: 'Enter an API key before running validation.',
        lastErrorCode: 'auth_missing_key',
        quota: emptyQuotaSnapshot()
      };
      return this.buildProviderSnapshot(providerId);
    }

    const pref = this.store.saveProviderPreference(
      providerId,
      modelId !== undefined ? { selectedModelId: modelId } : {}
    );
    const settings = this.store.getSettings();
    const privacyPolicy = this.buildPrivacyPolicy(settings.localOnlyMode);

    this.providerTelemetry[providerId] = {
      ...this.providerTelemetry[providerId],
      status: 'VALIDATING',
      lastErrorMessage: null,
      lastErrorCode: null
    };

    try {
      const response = await this.adapters[providerId].complete(
        {
          requestId: `validate-${randomUUID()}`,
          modelId: pref.selectedModelId,
          messages: [{ role: 'user', content: 'Reply with exact word READY.' }],
          reasoningLevel: 'fast',
          maxOutputTokens: 16,
          temperature: 0,
          containsProjectCode: false,
          timeoutMs: 15_000
        },
        privacyPolicy
      );

      this.providerTelemetry[providerId] = {
        status: 'CONNECTED',
        lastValidatedAtIso: new Date().toISOString(),
        lastValidatedModel: response.modelVersion,
        lastLatencyMs: response.latencyMs,
        lastErrorMessage: null,
        lastErrorCode: null,
        quota: response.quota
      };
    } catch (err) {
      this.recordProviderFailure(providerId, err);
    }

    return this.buildProviderSnapshot(providerId);
  }

  private buildPrivacyPolicy(localOnlyMode: boolean): PrivacyRuntimePolicy {
    const acked = new Set<ProviderId>();
    if (this.store.getProviderPreference('gemini').privacyAcknowledged) {
      acked.add('gemini');
    }
    if (this.store.getProviderPreference('groq').privacyAcknowledged) {
      acked.add('groq');
    }
    return {
      localOnlyMode,
      acknowledgedCloudProviders: acked
    };
  }

  private recordProviderFailure(providerId: ProviderId, err: unknown): NormalizedProviderError {
    if (err instanceof NormalizedProviderError) {
      if (err.code === 'request_cancelled') {
        return err;
      }
      const nextStatus: ProviderConnectionStatus =
        err.code === 'auth_missing_key'
          ? 'NOT_CONFIGURED'
          : err.code === 'network_unreachable' || err.code === 'privacy_gate_blocked'
            ? 'UNAVAILABLE'
            : 'ERROR';

      this.providerTelemetry[providerId] = {
        ...this.providerTelemetry[providerId],
        status: nextStatus,
        lastErrorMessage: this.redactor.redactText(err.message),
        lastErrorCode: err.code,
        quota: err.quota
      };
      return err;
    }

    const safeMessage = this.redactor.redactText(err instanceof Error ? err.message : String(err));
    const wrapped = new NormalizedProviderError({
      providerId,
      code: 'provider_overloaded_or_5xx',
      message: safeMessage,
      retryableSameProvider: false,
      fallbackEligible: false
    });
    this.providerTelemetry[providerId] = {
      ...this.providerTelemetry[providerId],
      status: 'ERROR',
      lastErrorMessage: safeMessage,
      lastErrorCode: wrapped.code
    };
    return wrapped;
  }

  private emitTimeline(
    taskId: string,
    kind: TimelineEventKind,
    title: string,
    detail: string | null = null,
    diffPreview: UnifiedDiffPreview | null = null
  ): TaskTimelineEvent {
    const seq = (this.timelineCounters.get(taskId) ?? 0) + 1;
    this.timelineCounters.set(taskId, seq);
    return this.store.appendTimelineEvent({
      id: randomUUID(),
      taskId,
      seq,
      kind,
      title,
      detail,
      diffPreview,
      createdAtIso: new Date().toISOString()
    });
  }

  async startAgentTask(
    input: StartAgentTaskInput
  ): Promise<{ task: AgentTaskRecord; conversationId: string }> {
    const prompt = input.prompt.trim();
    if (prompt.length === 0) {
      throw new Error('Task prompt cannot be empty.');
    }

    const { workspace, tools } = this.getToolsForWorkspaceId(input.workspaceId);
    if (!this.vault.hasSecret(input.providerId)) {
      throw new Error(
        `Provider "${PROVIDER_CATALOG[input.providerId].displayName}" has no API key staged in session memory.`
      );
    }

    const settings = this.store.getSettings();
    const privacyPolicy = this.buildPrivacyPolicy(settings.localOnlyMode);
    if (privacyPolicy.localOnlyMode) {
      throw new Error('Local-Only Mode is active. Disable Local-Only Mode before sending tasks to a cloud provider.');
    }
    if (!privacyPolicy.acknowledgedCloudProviders.has(input.providerId)) {
      throw new Error(
        `Acknowledge the ${PROVIDER_CATALOG[input.providerId].displayName} privacy notice before sending workspace tasks.`
      );
    }

    this.store.saveProviderPreference(input.providerId, { selectedModelId: input.modelId });
    this.store.saveSettings({
      activeProviderId: input.providerId,
      reasoningLevel: input.reasoningLevel
    });

    // Persist conversation ONLY now that the user has genuinely started a task
    let conversation = input.conversationId ? this.store.getConversationById(input.conversationId) : null;
    if (!conversation || conversation.workspaceId !== workspace.id) {
      const titleSnippet = prompt.replace(/\s+/g, ' ').slice(0, 72);
      conversation = this.store.createConversation(randomUUID(), workspace.id, titleSnippet);
    }

    const now = new Date().toISOString();
    this.store.appendMessage({
      id: randomUUID(),
      conversationId: conversation.id,
      role: 'user',
      content: prompt,
      toolCalls: [],
      toolCallId: null,
      toolName: null,
      usage: null,
      createdAtIso: now
    });

    const autonomyPolicy: TaskAutonomyPolicy = {
      readOnlyWorkspaceTools: 'auto',
      fileWriteMode: input.fileWriteMode,
      fileDeleteMode: 'ask_always',
      commandMode: 'ask_always'
    };

    const taskId = randomUUID();
    this.timelineCounters.set(taskId, 0);
    this.store.insertTask({
      id: taskId,
      conversationId: conversation.id,
      workspaceId: workspace.id,
      prompt,
      providerId: input.providerId,
      modelId: input.modelId,
      reasoningLevel: input.reasoningLevel,
      autonomyPolicy,
      status: 'running',
      finalResponse: null,
      errorMessage: null,
      createdAtIso: now,
      updatedAtIso: now
    });

    this.emitTimeline(
      taskId,
      'task_started',
      `Task started on ${PROVIDER_CATALOG[input.providerId].displayName} (${input.modelId})`,
      `Autonomy: read=auto, file_write=${autonomyPolicy.fileWriteMode}, delete=ask_always, command=ask_always`
    );

    const abortController = new AbortController();
    this.activeTaskControllers.set(taskId, abortController);

    const loopPromise = this.executeSingleAgentLoop({
      taskId,
      conversationId: conversation.id,
      workspace,
      tools,
      providerId: input.providerId,
      modelId: input.modelId,
      reasoningLevel: input.reasoningLevel,
      autonomyPolicy,
      signal: abortController.signal
    }).finally(() => {
      this.activeTaskControllers.delete(taskId);
      this.activeTaskPromises.delete(taskId);
    });

    this.activeTaskPromises.set(taskId, loopPromise);

    const hydrated = this.store.getTaskById(taskId);
    if (!hydrated) {
      throw new Error('Failed to load newly created task record.');
    }
    return {
      task: hydrated,
      conversationId: conversation.id
    };
  }

  private async executeSingleAgentLoop(params: {
    taskId: string;
    conversationId: string;
    workspace: WorkspaceRecord;
    tools: WorkspaceToolsService;
    providerId: ProviderId;
    modelId: string;
    reasoningLevel: AgentTaskRecord['reasoningLevel'];
    autonomyPolicy: TaskAutonomyPolicy;
    signal: AbortSignal;
  }): Promise<void> {
    const { taskId, conversationId, workspace, tools, providerId, modelId, reasoningLevel, autonomyPolicy, signal } =
      params;

    try {
      const topFiles = tools.listFlatRelativePaths('.', 120);
      const workspaceListing =
        topFiles.length === 0 ? '(Workspace directory is currently empty: 0 files)' : topFiles.join('\n');

      this.emitTimeline(
        taskId,
        'context_prepared',
        `Prepared workspace context (${topFiles.length} entries indexed)`,
        `Workspace root: ${workspace.name}`
      );

      const systemPrompt = [
        `You are the ZURO CODE coding agent operating strictly inside the user's selected local workspace "${workspace.name}".`,
        'Rules:',
        '- Use the provided workspace tools (`list_files`, `read_file`, `search_files`, `create_file`, `write_file`, `edit_file`, `delete_file`, `run_command`) to inspect and modify real files.',
        '- Never invent file contents or claim an operation succeeded unless the tool returned success.',
        '- Keep paths relative to the workspace root and never attempt to access paths outside the workspace.',
        '- Prefer `create_file` for brand-new files and `edit_file` for targeted modifications to existing files.',
        '',
        'Current workspace entries:',
        workspaceListing
      ].join('\n');

      for (let turn = 1; turn <= MAX_AGENT_TURNS; turn++) {
        if (signal.aborted) {
          throw new NormalizedProviderError({
            providerId,
            code: 'request_cancelled',
            message: 'Task cancelled by user.',
            retryableSameProvider: false,
            fallbackEligible: false
          });
        }

        const storedMessages = this.store.listMessages(conversationId);
        const providerMessages = [
          { role: 'system' as const, content: systemPrompt },
          ...storedMessages.map((m) => {
            const pm: {
              role: 'user' | 'assistant' | 'tool';
              content: string;
              toolCalls?: ChatMessageRecord['toolCalls'];
              toolCallId?: string;
              toolName?: string;
            } = {
              role: m.role,
              content: m.content
            };
            if (m.toolCalls.length > 0) {
              pm.toolCalls = m.toolCalls;
            }
            if (m.toolCallId !== null) {
              pm.toolCallId = m.toolCallId;
            }
            if (m.toolName !== null) {
              pm.toolName = m.toolName;
            }
            return pm;
          })
        ];

        this.emitTimeline(
          taskId,
          'provider_request',
          `Turn ${turn}: Requesting ${PROVIDER_CATALOG[providerId].displayName} (${modelId})`,
          `Messages in context: ${providerMessages.length}`
        );

        const settings = this.store.getSettings();
        const privacyPolicy = this.buildPrivacyPolicy(settings.localOnlyMode);

        const response = await this.adapters[providerId].complete(
          {
            requestId: `${taskId}-t${turn}`,
            modelId,
            messages: providerMessages,
            reasoningLevel,
            scopedTools: WORKSPACE_SCOPED_TOOL_DEFINITIONS,
            containsProjectCode: true,
            timeoutMs: 45_000
          },
          privacyPolicy,
          signal
        );

        this.providerTelemetry[providerId] = {
          status: 'CONNECTED',
          lastValidatedAtIso: new Date().toISOString(),
          lastValidatedModel: response.modelVersion,
          lastLatencyMs: response.latencyMs,
          lastErrorMessage: null,
          lastErrorCode: null,
          quota: response.quota
        };

        this.store.appendMessage({
          id: randomUUID(),
          conversationId,
          role: 'assistant',
          content: response.text,
          toolCalls: response.toolCalls,
          toolCallId: null,
          toolName: null,
          usage: response.usage,
          createdAtIso: new Date().toISOString()
        });

        const tokenInfo =
          response.usage.usageSource === 'provider_reported'
            ? `tokens in=${response.usage.inputTokens ?? '?'} out=${response.usage.outputTokens ?? '?'}`
            : 'token usage unavailable';

        this.emitTimeline(
          taskId,
          'model_response',
          `Model responded in ${response.latencyMs}ms (${response.modelVersion})`,
          `${tokenInfo} | toolCalls=${response.toolCalls.length}`
        );

        if (response.toolCalls.length === 0) {
          this.store.updateTaskStatus(taskId, 'completed', {
            finalResponse: response.text,
            errorMessage: null
          });
          this.emitTimeline(
            taskId,
            'task_completed',
            'Task completed',
            response.text.slice(0, 240) || null
          );
          return;
        }

        for (const call of response.toolCalls) {
          if (signal.aborted) {
            throw new NormalizedProviderError({
              providerId,
              code: 'request_cancelled',
              message: 'Task cancelled by user.',
              retryableSameProvider: false,
              fallbackEligible: false
            });
          }

          this.emitTimeline(
            taskId,
            'tool_requested',
            `Requested tool: ${call.toolName}`,
            this.redactor.redactText(call.argumentsJson).slice(0, 300)
          );

          const toolOutput = await this.dispatchAgentToolCall({
            taskId,
            workspaceId: workspace.id,
            tools,
            toolName: call.toolName,
            argumentsJson: call.argumentsJson,
            autonomyPolicy,
            signal
          });

          this.store.appendMessage({
            id: randomUUID(),
            conversationId,
            role: 'tool',
            content: toolOutput,
            toolCalls: [],
            toolCallId: call.id,
            toolName: call.toolName,
            usage: null,
            createdAtIso: new Date().toISOString()
          });
        }
      }

      const maxTurnMsg = `Stopped after ${MAX_AGENT_TURNS} tool-execution turns to conserve API quota. Review progress and start a follow-up task if needed.`;
      this.store.updateTaskStatus(taskId, 'completed', {
        finalResponse: maxTurnMsg,
        errorMessage: null
      });
      this.emitTimeline(taskId, 'task_completed', 'Reached turn budget limit', maxTurnMsg);
    } catch (err) {
      if (signal.aborted || (err instanceof NormalizedProviderError && err.code === 'request_cancelled')) {
        this.store.updateTaskStatus(taskId, 'cancelled', {
          errorMessage: 'Cancelled by user.'
        });
        this.emitTimeline(taskId, 'task_cancelled', 'Task cancelled by user');
        return;
      }

      const normalized = this.recordProviderFailure(providerId, err);
      this.store.updateTaskStatus(taskId, 'failed', {
        errorMessage: normalized.message
      });
      this.emitTimeline(taskId, 'task_failed', `Task failed (${normalized.code})`, normalized.message);
    }
  }

  private async dispatchAgentToolCall(params: {
    taskId: string;
    workspaceId: string;
    tools: WorkspaceToolsService;
    toolName: string;
    argumentsJson: string;
    autonomyPolicy: TaskAutonomyPolicy;
    signal: AbortSignal;
  }): Promise<string> {
    const { taskId, workspaceId, tools, toolName, argumentsJson, autonomyPolicy, signal } = params;

    let args: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(argumentsJson || '{}');
      args =
        parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
    } catch {
      const msg = `Invalid JSON arguments for tool "${toolName}".`;
      this.emitTimeline(taskId, 'tool_failed', `Tool argument parse failed: ${toolName}`, msg);
      return JSON.stringify({ ok: false, error: msg });
    }

    try {
      if (toolName === 'list_files') {
        const subpath = typeof args.subpath === 'string' && args.subpath.trim() ? args.subpath : '.';
        const files = tools.listFlatRelativePaths(subpath, 200);
        this.emitTimeline(taskId, 'tool_executed', `list_files(${subpath})`, `${files.length} entries`);
        return JSON.stringify({ ok: true, subpath, entries: files });
      }

      if (toolName === 'read_file') {
        const relPath = typeof args.path === 'string' ? args.path : '';
        const startLine = typeof args.start_line === 'number' ? args.start_line : undefined;
        const endLine = typeof args.end_line === 'number' ? args.end_line : undefined;
        const file = tools.readFileContent(relPath, startLine, endLine);
        const safeContent = this.redactor.redactText(file.content);
        this.emitTimeline(
          taskId,
          'tool_executed',
          `read_file(${file.relativePath})`,
          file.isBinary ? 'Binary file skipped' : `${file.lineCount} lines (${file.sizeBytes} bytes)`
        );
        return JSON.stringify({
          ok: true,
          path: file.relativePath,
          isBinary: file.isBinary,
          lineCount: file.lineCount,
          content: safeContent
        });
      }

      if (toolName === 'search_files') {
        const query = typeof args.query === 'string' ? args.query : '';
        const subpath = typeof args.subpath === 'string' && args.subpath.trim() ? args.subpath : '.';
        const matches = tools.searchFiles(query, subpath);
        this.emitTimeline(
          taskId,
          'tool_executed',
          `search_files("${query}")`,
          `${matches.length} matches`
        );
        return JSON.stringify({
          ok: true,
          query,
          matches: matches.map((m) => ({
            ...m,
            linePreview: this.redactor.redactText(m.linePreview)
          }))
        });
      }

      if (
        toolName === 'create_file' ||
        toolName === 'write_file' ||
        toolName === 'edit_file' ||
        toolName === 'delete_file'
      ) {
        let mutation: PreparedFileMutation;
        if (toolName === 'create_file') {
          mutation = tools.prepareCreateFile(String(args.path ?? ''), String(args.content ?? ''));
        } else if (toolName === 'write_file') {
          mutation = tools.prepareWriteFile(String(args.path ?? ''), String(args.content ?? ''));
        } else if (toolName === 'edit_file') {
          mutation = tools.prepareEditFile(
            String(args.path ?? ''),
            String(args.old_text ?? ''),
            String(args.new_text ?? '')
          );
        } else {
          mutation = tools.prepareDeleteFile(String(args.path ?? ''));
        }

        const requiresApproval =
          mutation.kind === 'file_delete' || autonomyPolicy.fileWriteMode === 'ask_always';

        if (requiresApproval) {
          const decision = await this.awaitUserApproval({
            taskId,
            workspaceId,
            kind: mutation.kind,
            toolName: mutation.toolName,
            summary: mutation.summary,
            targetRelativePath: mutation.relativePath,
            diffPreview: mutation.diffPreview,
            command: null,
            cwd: null,
            signal
          });

          if (decision === 'rejected') {
            return JSON.stringify({
              ok: false,
              status: 'rejected_by_user',
              path: mutation.relativePath,
              message: `User rejected ${mutation.toolName} on "${mutation.relativePath}".`
            });
          }
        }

        const applied = mutation.applyOnDisk();
        this.pushRecentDiff(mutation.diffPreview);
        this.emitTimeline(
          taskId,
          'tool_executed',
          `${mutation.toolName} applied: ${mutation.relativePath}`,
          `Verified on disk: ${applied.verifiedExistsOnDisk ? 'exists' : 'deleted'} (+${mutation.diffPreview.additions} / -${mutation.diffPreview.deletions})`,
          mutation.diffPreview
        );

        return JSON.stringify({
          ok: true,
          path: mutation.relativePath,
          operation: mutation.diffPreview.operation,
          verifiedExistsOnDisk: applied.verifiedExistsOnDisk,
          additions: mutation.diffPreview.additions,
          deletions: mutation.diffPreview.deletions
        });
      }

      if (toolName === 'run_command') {
        const rawCmd = typeof args.command === 'string' ? args.command : '';
        const relCwd = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd : '.';
        const validated = validateSafeCommandProposal(tools.guard, rawCmd, relCwd);

        const executionId = randomUUID();
        const cmdRecord: CommandExecutionRecord = {
          id: executionId,
          workspaceId,
          taskId,
          command: validated.command,
          cwd: validated.canonicalCwd,
          status: 'awaiting_approval',
          exitCode: null,
          stdout: '',
          stderr: '',
          startedAtIso: new Date().toISOString(),
          finishedAtIso: null
        };
        this.commandExecutions.set(executionId, cmdRecord);

        const decision = await this.awaitUserApproval({
          taskId,
          workspaceId,
          kind: 'command_exec',
          toolName: 'run_command',
          summary: `Run command in ${validated.relativeCwd}: ${validated.command}`,
          targetRelativePath: null,
          diffPreview: null,
          command: validated.command,
          cwd: validated.canonicalCwd,
          signal
        });

        if (decision === 'rejected') {
          cmdRecord.status = 'rejected';
          cmdRecord.finishedAtIso = new Date().toISOString();
          return JSON.stringify({
            ok: false,
            status: 'rejected_by_user',
            message: 'User rejected command execution.'
          });
        }

        cmdRecord.status = 'running';
        const onAbort = (): void => {
          this.commandRunner.cancel(executionId);
        };
        signal.addEventListener('abort', onAbort, { once: true });

        try {
          const outcome = await this.commandRunner.runApprovedCommand({
            executionId,
            command: validated.command,
            canonicalCwd: validated.canonicalCwd,
            redactor: this.redactor
          });
          cmdRecord.exitCode = outcome.exitCode;
          cmdRecord.stdout = outcome.stdout;
          cmdRecord.stderr = outcome.stderr;
          cmdRecord.finishedAtIso = new Date().toISOString();
          cmdRecord.status = outcome.cancelled
            ? 'cancelled'
            : outcome.exitCode === 0
              ? 'completed'
              : 'failed';

          this.emitTimeline(
            taskId,
            cmdRecord.status === 'completed' ? 'tool_executed' : 'tool_failed',
            `Command exited (${outcome.exitCode ?? 'signal'}): ${validated.command}`,
            (outcome.stdout || outcome.stderr).slice(0, 280) || null
          );

          return JSON.stringify({
            ok: outcome.exitCode === 0 && !outcome.cancelled,
            exitCode: outcome.exitCode,
            stdout: outcome.stdout,
            stderr: outcome.stderr,
            cancelled: outcome.cancelled,
            timedOut: outcome.timedOut
          });
        } finally {
          signal.removeEventListener('abort', onAbort);
        }
      }

      const unknownMsg = `Unknown tool "${toolName}".`;
      this.emitTimeline(taskId, 'tool_failed', unknownMsg);
      return JSON.stringify({ ok: false, error: unknownMsg });
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      const safeErr = this.redactor.redactText(err instanceof Error ? err.message : String(err));
      this.emitTimeline(taskId, 'tool_failed', `Tool failed: ${toolName}`, safeErr);
      return JSON.stringify({ ok: false, error: safeErr });
    }
  }

  private async awaitUserApproval(params: {
    taskId: string;
    workspaceId: string;
    kind: ApprovalRecord['kind'];
    toolName: string;
    summary: string;
    targetRelativePath: string | null;
    diffPreview: UnifiedDiffPreview | null;
    command: string | null;
    cwd: string | null;
    signal: AbortSignal;
  }): Promise<'approved' | 'rejected'> {
    const approvalId = randomUUID();
    const record: ApprovalRecord = {
      id: approvalId,
      taskId: params.taskId,
      workspaceId: params.workspaceId,
      kind: params.kind,
      toolName: params.toolName,
      status: 'pending',
      summary: params.summary,
      targetRelativePath: params.targetRelativePath,
      diffPreview: params.diffPreview,
      command: params.command,
      cwd: params.cwd,
      createdAtIso: new Date().toISOString(),
      resolvedAtIso: null
    };

    this.store.updateTaskStatus(params.taskId, 'awaiting_approval');
    this.emitTimeline(
      params.taskId,
      'approval_required',
      `Approval required: ${params.summary}`,
      params.command ? `cwd: ${params.cwd}` : params.targetRelativePath,
      params.diffPreview
    );

    return new Promise<'approved' | 'rejected'>((resolve, reject) => {
      const onAbort = (): void => {
        this.pendingApprovals.delete(approvalId);
        record.status = 'rejected';
        record.resolvedAtIso = new Date().toISOString();
        this.approvalHistory.unshift(record);
        reject(new Error('Cancelled while awaiting user approval.'));
      };

      if (params.signal.aborted) {
        onAbort();
        return;
      }

      params.signal.addEventListener('abort', onAbort, { once: true });

      this.pendingApprovals.set(approvalId, {
        record,
        resolveDecision: (decision) => {
          params.signal.removeEventListener('abort', onAbort);
          record.status = decision;
          record.resolvedAtIso = new Date().toISOString();
          this.pendingApprovals.delete(approvalId);
          this.approvalHistory.unshift(record);

          this.store.updateTaskStatus(params.taskId, 'running');
          this.emitTimeline(
            params.taskId,
            'approval_resolved',
            `Approval ${decision}: ${params.summary}`,
            null,
            params.diffPreview
          );
          resolve(decision);
        }
      });
    });
  }

  async cancelAgentTask(taskId: string): Promise<AgentTaskRecord> {
    const controller = this.activeTaskControllers.get(taskId);
    if (controller) {
      controller.abort();
      await this.waitForTaskIdle(taskId);
    }
    const updated = this.store.getTaskById(taskId);
    if (!updated) {
      throw new Error(`Task "${taskId}" not found.`);
    }
    return updated;
  }

  async resolveApproval(approvalId: string, decision: 'approved' | 'rejected'): Promise<ApprovalRecord> {
    const pending = this.pendingApprovals.get(approvalId);
    if (!pending) {
      const historical = this.approvalHistory.find((a) => a.id === approvalId);
      if (historical) {
        return historical;
      }
      throw new Error(`Pending approval "${approvalId}" not found.`);
    }
    pending.resolveDecision(decision);
    return pending.record;
  }

  async requestCommandExecution(
    workspaceId: string,
    command: string,
    relativeCwd = '.'
  ): Promise<{ approval: ApprovalRecord; execution: CommandExecutionRecord }> {
    const { tools } = this.getToolsForWorkspaceId(workspaceId);
    const validated = validateSafeCommandProposal(tools.guard, command, relativeCwd);

    const executionId = randomUUID();
    const execution: CommandExecutionRecord = {
      id: executionId,
      workspaceId,
      taskId: null,
      command: validated.command,
      cwd: validated.canonicalCwd,
      status: 'awaiting_approval',
      exitCode: null,
      stdout: '',
      stderr: '',
      startedAtIso: new Date().toISOString(),
      finishedAtIso: null
    };
    this.commandExecutions.set(executionId, execution);

    const approvalId = randomUUID();
    const approval: ApprovalRecord = {
      id: approvalId,
      taskId: null,
      workspaceId,
      kind: 'command_exec',
      toolName: 'run_command',
      status: 'pending',
      summary: `Run command in ${validated.relativeCwd}: ${validated.command}`,
      targetRelativePath: null,
      diffPreview: null,
      command: validated.command,
      cwd: validated.canonicalCwd,
      createdAtIso: new Date().toISOString(),
      resolvedAtIso: null
    };

    this.pendingApprovals.set(approvalId, {
      record: approval,
      resolveDecision: (decision) => {
        approval.status = decision;
        approval.resolvedAtIso = new Date().toISOString();
        this.pendingApprovals.delete(approvalId);
        this.approvalHistory.unshift(approval);

        if (decision === 'rejected') {
          execution.status = 'rejected';
          execution.finishedAtIso = new Date().toISOString();
          return;
        }

        execution.status = 'running';
        void this.commandRunner
          .runApprovedCommand({
            executionId,
            command: validated.command,
            canonicalCwd: validated.canonicalCwd,
            redactor: this.redactor
          })
          .then((outcome) => {
            execution.exitCode = outcome.exitCode;
            execution.stdout = outcome.stdout;
            execution.stderr = outcome.stderr;
            execution.finishedAtIso = new Date().toISOString();
            execution.status = outcome.cancelled
              ? 'cancelled'
              : outcome.exitCode === 0
                ? 'completed'
                : 'failed';
          });
      }
    });

    return { approval, execution };
  }

  async cancelCommandExecution(executionId: string): Promise<CommandExecutionRecord> {
    const record = this.commandExecutions.get(executionId);
    if (!record) {
      throw new Error(`Command execution "${executionId}" not found.`);
    }
    this.commandRunner.cancel(executionId);
    return record;
  }
}
