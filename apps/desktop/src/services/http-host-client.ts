import type {
  AgentTaskRecord,
  AppSettingsSnapshot,
  ApprovalRecord,
  BootstrapStateSnapshot,
  CommandExecutionRecord,
  DirectoryBrowseResult,
  ProviderId,
  ProviderStateSnapshot,
  StartAgentTaskInput,
  UnifiedDiffPreview,
  WorkspaceFileContent,
  WorkspaceFileNode,
  WorkspaceRecord,
  WorkspaceSearchMatch,
  ZuroHostRuntimePort
} from '@zuro-code/core';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json'
  };
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        ...headers,
        ...(init?.headers as Record<string, string> | undefined)
      }
    });
  } catch (err) {
    throw new Error(
      `Local host runtime unreachable: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response from local runtime (HTTP ${res.status}).`);
    }
  }

  if (!res.ok) {
    const errMsg =
      parsed !== null &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  return parsed as T;
}

/**
 * Browser-side implementation of ZuroHostRuntimePort using strictly relative `/api/*` URLs
 * so it works identically on local workstations and proxied preview hosts.
 */
export class HttpHostRuntimeClient implements ZuroHostRuntimePort {
  getBootstrapState(conversationId?: string | null): Promise<BootstrapStateSnapshot> {
    const qs = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : '';
    return requestJson<BootstrapStateSnapshot>(`/api/bootstrap${qs}`);
  }

  updateSettings(patch: Partial<AppSettingsSnapshot>): Promise<AppSettingsSnapshot> {
    return requestJson<AppSettingsSnapshot>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  }

  browseDirectories(dirPath?: string): Promise<DirectoryBrowseResult> {
    const qs = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
    return requestJson<DirectoryBrowseResult>(`/api/fs/browse${qs}`);
  }

  openWorkspace(folderPath: string): Promise<{
    workspace: WorkspaceRecord;
    files: ReadonlyArray<WorkspaceFileNode>;
  }> {
    return requestJson('/api/workspaces/open', {
      method: 'POST',
      body: JSON.stringify({ folderPath })
    });
  }

  createProject(
    parentDirPath: string,
    folderName: string
  ): Promise<{
    workspace: WorkspaceRecord;
    files: ReadonlyArray<WorkspaceFileNode>;
  }> {
    return requestJson('/api/workspaces/create', {
      method: 'POST',
      body: JSON.stringify({ parentDirPath, folderName })
    });
  }

  listWorkspaceFiles(workspaceId: string): Promise<ReadonlyArray<WorkspaceFileNode>> {
    return requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/files`);
  }

  readWorkspaceFile(workspaceId: string, relativePath: string): Promise<WorkspaceFileContent> {
    return requestJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/file?path=${encodeURIComponent(relativePath)}`
    );
  }

  saveWorkspaceFile(
    workspaceId: string,
    relativePath: string,
    content: string
  ): Promise<{ file: WorkspaceFileContent; diff: UnifiedDiffPreview }> {
    return requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/file`, {
      method: 'PUT',
      body: JSON.stringify({ relativePath, content })
    });
  }

  createWorkspaceFile(
    workspaceId: string,
    relativePath: string,
    content: string
  ): Promise<{ file: WorkspaceFileContent; diff: UnifiedDiffPreview }> {
    return requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/file`, {
      method: 'POST',
      body: JSON.stringify({ relativePath, content })
    });
  }

  deleteWorkspaceFile(
    workspaceId: string,
    relativePath: string
  ): Promise<{ diff: UnifiedDiffPreview }> {
    return requestJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/file?path=${encodeURIComponent(relativePath)}`,
      { method: 'DELETE' }
    );
  }

  searchWorkspaceFiles(
    workspaceId: string,
    query: string
  ): Promise<ReadonlyArray<WorkspaceSearchMatch>> {
    return requestJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/search?q=${encodeURIComponent(query)}`
    );
  }

  stageProviderKey(providerId: ProviderId, rawApiKey: string): Promise<ProviderStateSnapshot> {
    return requestJson(`/api/providers/${encodeURIComponent(providerId)}/key`, {
      method: 'POST',
      body: JSON.stringify({ rawApiKey })
    });
  }

  clearProviderKey(providerId: ProviderId): Promise<ProviderStateSnapshot> {
    return requestJson(`/api/providers/${encodeURIComponent(providerId)}/key`, {
      method: 'DELETE'
    });
  }

  setProviderPreferences(
    providerId: ProviderId,
    prefs: { privacyAcknowledged?: boolean; selectedModelId?: string }
  ): Promise<ProviderStateSnapshot> {
    return requestJson(`/api/providers/${encodeURIComponent(providerId)}/preferences`, {
      method: 'PATCH',
      body: JSON.stringify(prefs)
    });
  }

  validateProviderConnection(
    providerId: ProviderId,
    modelId?: string
  ): Promise<ProviderStateSnapshot> {
    return requestJson(`/api/providers/${encodeURIComponent(providerId)}/validate`, {
      method: 'POST',
      body: JSON.stringify(modelId !== undefined ? { modelId } : {})
    });
  }

  startAgentTask(
    input: StartAgentTaskInput
  ): Promise<{ task: AgentTaskRecord; conversationId: string }> {
    return requestJson('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(input)
    });
  }

  cancelAgentTask(taskId: string): Promise<AgentTaskRecord> {
    return requestJson(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST'
    });
  }

  resolveApproval(approvalId: string, decision: 'approved' | 'rejected'): Promise<ApprovalRecord> {
    return requestJson(`/api/approvals/${encodeURIComponent(approvalId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision })
    });
  }

  requestCommandExecution(
    workspaceId: string,
    command: string,
    relativeCwd?: string
  ): Promise<{ approval: ApprovalRecord; execution: CommandExecutionRecord }> {
    return requestJson('/api/commands', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, command, relativeCwd })
    });
  }

  cancelCommandExecution(executionId: string): Promise<CommandExecutionRecord> {
    return requestJson(`/api/commands/${encodeURIComponent(executionId)}/cancel`, {
      method: 'POST'
    });
  }
}
