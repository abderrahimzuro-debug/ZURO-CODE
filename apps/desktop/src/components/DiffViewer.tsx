import React from 'react';
import { Check, X } from 'lucide-react';
import type { ApprovalRecord, UnifiedDiffPreview } from '@zuro-code/core';
import type { UiDictionary } from '../i18n/translations.ts';

interface DiffViewerProps {
  diff: UnifiedDiffPreview;
  pendingApproval?: ApprovalRecord | null;
  onResolveApproval?: (approvalId: string, decision: 'approved' | 'rejected') => void;
  t: UiDictionary;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  diff,
  pendingApproval,
  onResolveApproval,
  t
}) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="editor-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="code-ltr" style={{ fontWeight: 600 }}>
            {diff.filePath}
          </span>
          <span className="status-pill status-NOT_CONFIGURED">{diff.operation.toUpperCase()}</span>
          <span className="code-ltr" style={{ color: 'var(--status-connected-fg)', fontWeight: 600 }}>
            +{diff.additions}
          </span>
          <span className="code-ltr" style={{ color: 'var(--status-error-fg)', fontWeight: 600 }}>
            -{diff.deletions}
          </span>
        </div>

        {pendingApproval && pendingApproval.status === 'pending' && onResolveApproval && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onResolveApproval(pendingApproval.id, 'approved')}
            >
              <Check size={13} />
              {t.approveBtn}
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => onResolveApproval(pendingApproval.id, 'rejected')}
            >
              <X size={13} />
              {t.rejectBtn}
            </button>
          </div>
        )}
      </div>

      <div className="diff-container code-ltr">
        {diff.lines.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', padding: 12 }}>(Empty file / zero line changes)</div>
        ) : (
          <table className="diff-table">
            <tbody>
              {diff.lines.map((line, index) => {
                const rowClass =
                  line.kind === 'add'
                    ? 'diff-line-add'
                    : line.kind === 'remove'
                      ? 'diff-line-remove'
                      : '';
                const prefix = line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' ';
                return (
                  <tr key={index} className={rowClass}>
                    <td className="diff-line-num">{line.oldLineNumber ?? ''}</td>
                    <td className="diff-line-num">{line.newLineNumber ?? ''}</td>
                    <td className="diff-line-code">
                      {prefix} {line.content}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
