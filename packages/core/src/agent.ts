import type { UnifiedDiffPreview } from './diff.ts';
import type { ApprovalRecord, FileWriteAutonomyMode, TaskAutonomyPolicy } from './permissions.ts';
import type {
  ProviderId,
  ProviderStateSnapshot,
  ReasoningLevel,
  TokenUsageMetrics,
  ToolCallInvocation
} from './provider.ts';
import type { WorkspaceFileNode, WorkspaceRecord } from './workspace.ts';

export type ThemeMode = 'dark' | 'light' | 'system';

export type UiLocale = 'en' | 'ar';

export interface AppSettingsSnapshot {
  themeMode: ThemeMode;
  locale: UiLocale;
  localOnlyMode: boolean;
  activeProviderId: ProviderId;
  reasoningLevel: ReasoningLevel;
  defaultFileWriteAutonomy: FileWriteAutonomyMode;
}

export interface ConversationSummary {
  id: string;
  workspaceId: string;
  title: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ChatMessageRecord {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls: ReadonlyArray<ToolCallInvocation>;
  toolCallId: string | null;
  toolName: string | null;
  usage: TokenUsageMetrics | null;
  createdAtIso: string;
}

export type AgentTaskStatus =
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TimelineEventKind =
  | 'task_started'
  | 'context_prepared'
  | 'provider_request'
  | 'model_response'
  | 'tool_requested'
  | 'approval_required'
  | 'approval_resolved'
  | 'tool_executed'
  | 'tool_failed'
  | 'task_completed'
  | 'task_cancelled'
  | 'task_failed';

export interface TaskTimelineEvent {
  id: string;
  taskId: string;
  seq: number;
  kind: TimelineEventKind;
  title: string;
  detail: string | null;
  diffPreview: UnifiedDiffPreview | null;
  createdAtIso: string;
}

export interface AgentTaskRecord {
  id: string;
  conversationId: string;
  workspaceId: string;
  prompt: string;
  providerId: ProviderId;
  modelId: string;
  reasoningLevel: ReasoningLevel;
  autonomyPolicy: TaskAutonomyPolicy;
  status: AgentTaskStatus;
  finalResponse: string | null;
  errorMessage: string | null;
  createdAtIso: string;
  updatedAtIso: string;
  timeline: ReadonlyArray<TaskTimelineEvent>;
}

export interface CommandExecutionRecord {
  id: string;
  workspaceId: string;
  taskId: string | null;
  command: string;
  cwd: string;
  status: 'awaiting_approval' | 'running' | 'completed' | 'failed' | 'cancelled' | 'rejected';
  exitCode: number | null;
  stdout: string;
  stderr: string;
  startedAtIso: string;
  finishedAtIso: string | null;
}

export interface RuntimeEnvironmentDescriptor {
  runtimeKind: 'local_node_dev_host';
  platform: string;
  nodeVersion: string;
  secretStorageBackend: 'ephemeral_process_memory';
  windowsPackagingStatus: 'deferred_phase_1b';
}

export interface BootstrapStateSnapshot {
  runtime: RuntimeEnvironmentDescriptor;
  settings: AppSettingsSnapshot;
  providers: Readonly<Record<ProviderId, ProviderStateSnapshot>>;
  recentWorkspaces: ReadonlyArray<WorkspaceRecord>;
  activeWorkspace: WorkspaceRecord | null;
  workspaceFiles: ReadonlyArray<WorkspaceFileNode>;
  conversations: ReadonlyArray<ConversationSummary>;
  activeConversationId: string | null;
  messages: ReadonlyArray<ChatMessageRecord>;
  tasks: ReadonlyArray<AgentTaskRecord>;
  pendingApprovals: ReadonlyArray<ApprovalRecord>;
  recentDiffs: ReadonlyArray<UnifiedDiffPreview>;
  commandExecutions: ReadonlyArray<CommandExecutionRecord>;
}
