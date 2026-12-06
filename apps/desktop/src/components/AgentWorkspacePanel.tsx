import React, { useState } from 'react';
import {
  Check,
  GitCompare,
  MessageSquarePlus,
  Play,
  Shield,
  Square,
  Wrench,
  X
} from 'lucide-react';
import {
  PROVIDER_CATALOG,
  type AgentTaskRecord,
  type AppSettingsSnapshot,
  type ApprovalRecord,
  type ChatMessageRecord,
  type ConversationSummary,
  type FileWriteAutonomyMode,
  type ProviderId,
  type ProviderStateSnapshot,
  type ReasoningLevel,
  type UnifiedDiffPreview,
  type WorkspaceRecord
} from '@zuro-code/core';
import type { UiDictionary } from '../i18n/translations.ts';

interface AgentWorkspacePanelProps {
  workspace: WorkspaceRecord | null;
  settings: AppSettingsSnapshot;
  providers: Readonly<Record<ProviderId, ProviderStateSnapshot>>;
  conversations: ReadonlyArray<ConversationSummary>;
  activeConversationId: string | null;
  messages: ReadonlyArray<ChatMessageRecord>;
  tasks: ReadonlyArray<AgentTaskRecord>;
  pendingApprovals: ReadonlyArray<ApprovalRecord>;
  taskFileWriteMode: FileWriteAutonomyMode;
  onChangeTaskFileWriteMode: (mode: FileWriteAutonomyMode) => void;
  onSelectConversation: (conversationId: string | null) => void;
  onUpdateSettings: (patch: Partial<AppSettingsSnapshot>) => Promise<void>;
  onStartTask: (prompt: string) => Promise<void>;
  onCancelTask: (taskId: string) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: 'approved' | 'rejected') => Promise<void>;
  onInspectDiff: (diff: UnifiedDiffPreview, approval: ApprovalRecord | null) => void;
  onOpenProviderConfig: () => void;
  t: UiDictionary;
}

const REASONING_OPTIONS: ReadonlyArray<{ id: ReasoningLevel; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'fast', label: 'Fast' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'extra_high', label: 'Extra High' }
];

export const AgentWorkspacePanel: React.FC<AgentWorkspacePanelProps> = ({
  workspace,
  settings,
  providers,
  conversations,
  activeConversationId,
  messages,
  tasks,
  pendingApprovals,
  taskFileWriteMode,
  onChangeTaskFileWriteMode,
  onSelectConversation,
  onUpdateSettings,
  onStartTask,
  onCancelTask,
  onResolveApproval,
  onInspectDiff,
  onOpenProviderConfig,
  t
}) => {
  const [prompt, setPrompt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const activeProvider = providers[settings.activeProviderId];
  const activeApprovals = pendingApprovals.filter((a) => a.status === 'pending');
  const runningTask =
    tasks.find((task) => task.status === 'running' || task.status === 'awaiting_approval') ?? null;

  let blockerMessage: string | null = null;
  if (!workspace) {
    blockerMessage = t.composerBlockedNoWorkspace;
  } else if (settings.localOnlyMode) {
    blockerMessage = t.composerBlockedLocalOnly;
  } else if (!activeProvider.hasSessionKey) {
    blockerMessage = t.composerBlockedNoKey;
  } else if (!activeProvider.privacyAcknowledged) {
    blockerMessage = t.composerBlockedNoPrivacy;
  }

  const handleRunTask = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (blockerMessage || !prompt.trim() || runningTask) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onStartTask(prompt.trim());
      setPrompt('');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside className="zuro-agent-panel" aria-label={t.agentPanelTitle}>
      <div className="panel-header">
        <span>{t.agentPanelTitle}</span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!workspace}
          onClick={() => onSelectConversation(null)}
        >
          <MessageSquarePlus size={13} />
          {t.newConversation}
        </button>
      </div>

      {/* Conversation selector & Autonomy controls */}
      <div
        style={{
          padding: '8px 12px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          background: 'var(--bg-surface-2)'
        }}
      >
        {conversations.length === 0 ? (
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{t.noConversationsYet}</div>
        ) : (
          <select
            className="select-field"
            value={activeConversationId ?? ''}
            onChange={(e) => onSelectConversation(e.target.value || null)}
          >
            <option value="">+ {t.newConversation}</option>
            {conversations.map((conv) => (
              <option key={conv.id} value={conv.id}>
                {conv.title}
              </option>
            ))}
          </select>
        )}

        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 11,
              color: 'var(--text-secondary)',
              marginBottom: 3
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
              <Shield size={12} />
              {t.autonomyLabel}
            </span>
            <span className="status-pill status-NOT_CONFIGURED" style={{ fontSize: 10 }}>
              {taskFileWriteMode === 'allow_for_task' ? 'Task-Scoped Write' : 'Ask Before Write'}
            </span>
          </div>
          <select
            className="select-field"
            style={{ fontSize: 11.5 }}
            value={taskFileWriteMode}
            onChange={(e) => onChangeTaskFileWriteMode(e.target.value as FileWriteAutonomyMode)}
          >
            <option value="ask_always">{t.autonomyAskAlways}</option>
            <option value="allow_for_task">{t.autonomyAllowTask}</option>
          </select>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 3 }}>
            {t.autonomyFixedNote}
          </div>
        </div>
      </div>

      <div className="agent-scroll">
        {/* Pending Approvals */}
        {activeApprovals.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 12, color: 'var(--status-validating-fg)' }}>
              {t.pendingApprovalsTitle} ({activeApprovals.length})
            </div>
            {activeApprovals.map((app) => (
              <div key={app.id} className="approval-card">
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>{app.summary}</div>
                {app.command && (
                  <div className="code-ltr" style={{ fontSize: 11, marginBottom: 6 }}>
                    <div>
                      <strong>cmd:</strong> {app.command}
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>
                      <strong>cwd:</strong> {app.cwd}
                    </div>
                  </div>
                )}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                  {app.diffPreview && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onInspectDiff(app.diffPreview!, app)}
                    >
                      <GitCompare size={12} />
                      {t.reviewDiffBtn}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void onResolveApproval(app.id, 'approved')}
                  >
                    <Check size={12} />
                    {t.approveBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => void onResolveApproval(app.id, 'rejected')}
                  >
                    <X size={12} />
                    {t.rejectBtn}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Execution Timeline per Task */}
        <div>
          <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
            {t.timelineTitle}
          </div>
          {tasks.length === 0 ? (
            <div className="card-box" style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              {t.noTasksYet}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {tasks.map((task) => (
                <div key={task.id} className="card-box">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                      marginBottom: 4
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 12 }}>
                      {PROVIDER_CATALOG[task.providerId].displayName} ·{' '}
                      <span className="code-ltr">{task.modelId}</span>
                    </span>
                    <span
                      className={`status-pill status-${
                        task.status === 'completed'
                          ? 'CONNECTED'
                          : task.status === 'failed'
                            ? 'ERROR'
                            : task.status === 'cancelled'
                              ? 'NOT_CONFIGURED'
                              : 'VALIDATING'
                      }`}
                    >
                      {task.status.toUpperCase()}
                    </span>
                  </div>

                  <div style={{ fontSize: 12, marginBottom: 6 }}>{task.prompt}</div>

                  {(task.status === 'running' || task.status === 'awaiting_approval') && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      style={{ marginBottom: 6 }}
                      onClick={() => void onCancelTask(task.id)}
                    >
                      <Square size={11} />
                      {t.cancelTaskBtn}
                    </button>
                  )}

                  {task.errorMessage && (
                    <div
                      className="status-ERROR"
                      style={{ padding: '6px 8px', borderRadius: 4, fontSize: 11.5, marginBottom: 6 }}
                    >
                      {task.errorMessage}
                    </div>
                  )}

                  <ul className="timeline-list">
                    {task.timeline.map((ev) => (
                      <li key={ev.id} className="timeline-item">
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <span style={{ fontWeight: 600 }}>{ev.title}</span>
                          {ev.diffPreview && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '1px 5px', fontSize: 11 }}
                              onClick={() => onInspectDiff(ev.diffPreview!, null)}
                            >
                              <GitCompare size={11} />
                              Diff
                            </button>
                          )}
                        </div>
                        {ev.detail && (
                          <div
                            className="code-ltr"
                            style={{ color: 'var(--text-secondary)', fontSize: 11, marginTop: 2 }}
                          >
                            {ev.detail}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Conversation Messages */}
        {messages.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {messages.map((msg) => (
              <div
                key={msg.id}
                className="card-box"
                style={{
                  borderColor:
                    msg.role === 'user' ? 'rgba(59, 130, 246, 0.35)' : 'var(--border-subtle)',
                  background: msg.role === 'user' ? 'var(--accent-soft)' : 'var(--bg-surface-2)'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    color: 'var(--text-muted)',
                    marginBottom: 4
                  }}
                >
                  <span style={{ fontWeight: 700 }}>{msg.role.toUpperCase()}</span>
                  {msg.usage && msg.usage.usageSource === 'provider_reported' && (
                    <span className="code-ltr">
                      in:{msg.usage.inputTokens ?? '?'} out:{msg.usage.outputTokens ?? '?'}
                    </span>
                  )}
                </div>
                {msg.content && (
                  <div style={{ whiteSpace: 'pre-wrap', fontSize: 12.5 }}>{msg.content}</div>
                )}
                {msg.toolCalls.length > 0 && (
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {msg.toolCalls.map((tc) => (
                      <div
                        key={tc.id}
                        className="code-ltr"
                        style={{
                          padding: '4px 7px',
                          borderRadius: 4,
                          background: 'var(--bg-code)',
                          fontSize: 11
                        }}
                      >
                        <Wrench size={11} style={{ display: 'inline', marginRight: 5 }} />
                        <strong>{tc.toolName}</strong>({tc.argumentsJson})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Composer */}
      <form className="agent-composer" onSubmit={(e) => void handleRunTask(e)}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <select
            className="select-field"
            style={{ fontSize: 11.5 }}
            value={settings.activeProviderId}
            onChange={(e) => void onUpdateSettings({ activeProviderId: e.target.value as ProviderId })}
          >
            <option value="gemini">
              Gemini ({providers.gemini.selectedModelId}) · {providers.gemini.status}
            </option>
            <option value="groq">
              Groq ({providers.groq.selectedModelId}) · {providers.groq.status}
            </option>
          </select>

          <select
            className="select-field"
            style={{ fontSize: 11.5 }}
            value={settings.reasoningLevel}
            onChange={(e) =>
              void onUpdateSettings({ reasoningLevel: e.target.value as ReasoningLevel })
            }
          >
            {REASONING_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                Reasoning: {opt.label}
              </option>
            ))}
          </select>
        </div>

        {blockerMessage && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
              padding: '6px 8px',
              borderRadius: 5,
              background: 'var(--status-neutral-bg)',
              color: 'var(--text-secondary)',
              fontSize: 11.5
            }}
          >
            <span>{blockerMessage}</span>
            {workspace && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={onOpenProviderConfig}
              >
                {t.navProviders}
              </button>
            )}
          </div>
        )}

        {submitError && (
          <div className="status-ERROR" style={{ padding: '6px 8px', borderRadius: 4, fontSize: 11.5 }}>
            {submitError}
          </div>
        )}

        <textarea
          className="textarea-field"
          rows={3}
          placeholder={t.taskPromptPlaceholder}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={Boolean(blockerMessage) || Boolean(runningTask)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleRunTask(e);
            }
          }}
        />

        <button
          type="submit"
          className="btn btn-primary"
          disabled={Boolean(blockerMessage) || Boolean(runningTask) || submitting || !prompt.trim()}
        >
          <Play size={13} />
          {t.runTaskBtn}
        </button>
      </form>
    </aside>
  );
};
