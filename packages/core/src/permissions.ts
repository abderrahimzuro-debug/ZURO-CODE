import type { UnifiedDiffPreview } from './diff.ts';

export type FileWriteAutonomyMode = 'ask_always' | 'allow_for_task';

export interface TaskAutonomyPolicy {
  readOnlyWorkspaceTools: 'auto';
  fileWriteMode: FileWriteAutonomyMode;
  fileDeleteMode: 'ask_always';
  commandMode: 'ask_always';
}

export function defaultTaskAutonomyPolicy(): TaskAutonomyPolicy {
  return {
    readOnlyWorkspaceTools: 'auto',
    fileWriteMode: 'ask_always',
    fileDeleteMode: 'ask_always',
    commandMode: 'ask_always'
  };
}

export type PendingApprovalKind = 'file_write' | 'file_delete' | 'command_exec';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface ApprovalRecord {
  id: string;
  taskId: string | null;
  workspaceId: string;
  kind: PendingApprovalKind;
  toolName: string;
  status: ApprovalStatus;
  summary: string;
  targetRelativePath: string | null;
  diffPreview: UnifiedDiffPreview | null;
  command: string | null;
  cwd: string | null;
  createdAtIso: string;
  resolvedAtIso: string | null;
}
