import type {
  AgentTaskRecord,
  AppSettingsSnapshot,
  BootstrapStateSnapshot,
  CommandExecutionRecord
} from './agent.ts';
import type { UnifiedDiffPreview } from './diff.ts';
import type { ApprovalRecord, FileWriteAutonomyMode } from './permissions.ts';
import type { ProviderId, ProviderStateSnapshot, ReasoningLevel } from './provider.ts';
import type {
  DirectoryBrowseResult,
  WorkspaceFileContent,
  WorkspaceFileNode,
  WorkspaceRecord,
  WorkspaceSearchMatch
} from './workspace.ts';

export interface StartAgentTaskInput {
  workspaceId: string;
  conversationId?: string | null;
  prompt: string;
  providerId: ProviderId;
  modelId: string;
  reasoningLevel: ReasoningLevel;
  fileWriteMode: FileWriteAutonomyMode;
}

/**
 * Host abstraction boundary separating UI components from the local runtime.
 * Phase 1A implements this over the local Node.js development host (`/api/*`);
 * Phase 1B can swap in a native Windows Tauri 2 IPC host without rewriting UI or core logic.
 */
export interface ZuroHostRuntimePort {
  getBootstrapState(conversationId?: string | null): Promise<BootstrapStateSnapshot>;
  updateSettings(patch: Partial<AppSettingsSnapshot>): Promise<AppSettingsSnapshot>;

  // Directory selection & workspace operations
  browseDirectories(dirPath?: string): Promise<DirectoryBrowseResult>;
  openWorkspace(folderPath: string): Promise<{
    workspace: WorkspaceRecord;
    files: ReadonlyArray<WorkspaceFileNode>;
  }>;
  createProject(parentDirPath: string, folderName: string): Promise<{
    workspace: WorkspaceRecord;
    files: ReadonlyArray<WorkspaceFileNode>;
  }>;
  listWorkspaceFiles(workspaceId: string): Promise<ReadonlyArray<WorkspaceFileNode>>;
  readWorkspaceFile(workspaceId: string, relativePath: string): Promise<WorkspaceFileContent>;
  saveWorkspaceFile(
    workspaceId: string,
    relativePath: string,
    content: string
  ): Promise<{ file: WorkspaceFileContent; diff: UnifiedDiffPreview }>;
  createWorkspaceFile(
    workspaceId: string,
    relativePath: string,
    content: string
  ): Promise<{ file: WorkspaceFileContent; diff: UnifiedDiffPreview }>;
  deleteWorkspaceFile(workspaceId: string, relativePath: string): Promise<{ diff: UnifiedDiffPreview }>;
  searchWorkspaceFiles(workspaceId: string, query: string): Promise<ReadonlyArray<WorkspaceSearchMatch>>;

  // BYOK provider management (keys stay in backend process memory only)
  stageProviderKey(providerId: ProviderId, rawApiKey: string): Promise<ProviderStateSnapshot>;
  clearProviderKey(providerId: ProviderId): Promise<ProviderStateSnapshot>;
  setProviderPreferences(
    providerId: ProviderId,
    prefs: { privacyAcknowledged?: boolean; selectedModelId?: string }
  ): Promise<ProviderStateSnapshot>;
  validateProviderConnection(providerId: ProviderId, modelId?: string): Promise<ProviderStateSnapshot>;

  // Agent execution, approvals & guarded command execution
  startAgentTask(input: StartAgentTaskInput): Promise<{ task: AgentTaskRecord; conversationId: string }>;
  cancelAgentTask(taskId: string): Promise<AgentTaskRecord>;
  resolveApproval(approvalId: string, decision: 'approved' | 'rejected'): Promise<ApprovalRecord>;
  requestCommandExecution(
    workspaceId: string,
    command: string,
    relativeCwd?: string
  ): Promise<{ approval: ApprovalRecord; execution: CommandExecutionRecord }>;
  cancelCommandExecution(executionId: string): Promise<CommandExecutionRecord>;
}
