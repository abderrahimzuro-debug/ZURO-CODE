import React, { useState } from 'react';
import { Play, Square, Terminal, X } from 'lucide-react';
import type { CommandExecutionRecord, WorkspaceRecord } from '@zuro-code/core';
import type { UiDictionary } from '../i18n/translations.ts';

interface TerminalOutputDrawerProps {
  workspace: WorkspaceRecord | null;
  executions: ReadonlyArray<CommandExecutionRecord>;
  onProposeCommand: (command: string) => Promise<void>;
  onCancelCommand: (executionId: string) => Promise<void>;
  onClose: () => void;
  t: UiDictionary;
}

export const TerminalOutputDrawer: React.FC<TerminalOutputDrawerProps> = ({
  workspace,
  executions,
  onProposeCommand,
  onCancelCommand,
  onClose,
  t
}) => {
  const [commandInput, setCommandInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!workspace || !commandInput.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await onProposeCommand(commandInput.trim());
      setCommandInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="terminal-drawer">
      <div className="panel-header" style={{ paddingBlock: 6 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Terminal size={14} />
          {t.terminalTitle}
          <span style={{ fontWeight: 400, fontSize: 11, color: 'var(--text-muted)' }}>
            — {t.terminalSecurityNote}
          </span>
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t.closeTab}>
          <X size={14} />
        </button>
      </div>

      {workspace && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          style={{
            display: 'flex',
            gap: 6,
            padding: '6px 10px',
            borderBottom: '1px solid var(--border-subtle)'
          }}
        >
          <span
            className="code-ltr"
            style={{
              alignSelf: 'center',
              fontSize: 11.5,
              color: 'var(--text-muted)',
              maxWidth: 200,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {workspace.rootPath} $
          </span>
          <input
            type="text"
            className="input-field code-ltr"
            placeholder={t.commandPlaceholder}
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={submitting || !commandInput.trim()}
          >
            <Play size={12} />
            {t.proposeCommandBtn}
          </button>
        </form>
      )}

      <div className="panel-scroll code-ltr" style={{ fontSize: 11.5 }}>
        {error && (
          <div className="status-ERROR" style={{ padding: '6px 8px', borderRadius: 4, marginBottom: 6 }}>
            {error}
          </div>
        )}
        {executions.length === 0 ? (
          <div style={{ color: 'var(--text-muted)' }}>0 commands executed in this session.</div>
        ) : (
          executions.map((exec) => (
            <div
              key={exec.id}
              style={{
                marginBottom: 8,
                padding: 8,
                borderRadius: 6,
                background: 'var(--bg-code)',
                border: '1px solid var(--border-subtle)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>
                  <strong>$ {exec.command}</strong>{' '}
                  <span style={{ color: 'var(--text-muted)' }}>(cwd: {exec.cwd})</span>
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="status-pill status-NOT_CONFIGURED">
                    {exec.status}
                    {exec.exitCode !== null ? ` · exit=${exec.exitCode}` : ''}
                  </span>
                  {exec.status === 'running' && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => void onCancelCommand(exec.id)}
                    >
                      <Square size={11} />
                      Cancel
                    </button>
                  )}
                </div>
              </div>
              {exec.stdout && (
                <pre style={{ margin: '6px 0 0 0', whiteSpace: 'pre-wrap', color: 'var(--text-primary)' }}>
                  {exec.stdout}
                </pre>
              )}
              {exec.stderr && (
                <pre style={{ margin: '6px 0 0 0', whiteSpace: 'pre-wrap', color: 'var(--status-error-fg)' }}>
                  {exec.stderr}
                </pre>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
