import React, { useMemo, useRef } from 'react';
import {
  FileCode2,
  FolderOpen,
  FolderPlus,
  GitCompare,
  KeyRound,
  Save,
  X
} from 'lucide-react';
import {
  computeUnifiedDiff,
  type ApprovalRecord,
  type UnifiedDiffPreview,
  type WorkspaceRecord
} from '@zuro-code/core';
import type { UiDictionary } from '../i18n/translations.ts';
import { DiffViewer } from './DiffViewer.tsx';

export interface OpenEditorTab {
  relativePath: string;
  savedContent: string;
  draftContent: string;
  isBinary: boolean;
  showDiff: boolean;
}

interface CodeEditorPaneProps {
  workspace: WorkspaceRecord | null;
  recentWorkspaces: ReadonlyArray<WorkspaceRecord>;
  tabs: ReadonlyArray<OpenEditorTab>;
  activeTabPath: string | null;
  inspectedDiff: { diff: UnifiedDiffPreview; approval: ApprovalRecord | null } | null;
  onSelectTab: (relativePath: string) => void;
  onCloseTab: (relativePath: string) => void;
  onUpdateDraft: (relativePath: string, nextContent: string) => void;
  onSaveTab: (relativePath: string) => Promise<void>;
  onToggleTabDiff: (relativePath: string) => void;
  onCloseInspectedDiff: () => void;
  onResolveApproval: (approvalId: string, decision: 'approved' | 'rejected') => void;
  onCursorChange: (line: number, col: number) => void;
  onOpenFolderModal: () => void;
  onCreateProjectModal: () => void;
  onOpenProviderDrawer: () => void;
  onOpenRecentWorkspace: (rootPath: string) => void;
  t: UiDictionary;
}

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = ({
  workspace,
  recentWorkspaces,
  tabs,
  activeTabPath,
  inspectedDiff,
  onSelectTab,
  onCloseTab,
  onUpdateDraft,
  onSaveTab,
  onToggleTabDiff,
  onCloseInspectedDiff,
  onResolveApproval,
  onCursorChange,
  onOpenFolderModal,
  onCreateProjectModal,
  onOpenProviderDrawer,
  onOpenRecentWorkspace,
  t
}) => {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const activeTab = tabs.find((tab) => tab.relativePath === activeTabPath) ?? null;

  const lineNumbersText = useMemo(() => {
    if (!activeTab) return '1';
    const count = Math.max(1, activeTab.draftContent.split('\n').length);
    const nums: string[] = [];
    for (let i = 1; i <= count; i++) {
      nums.push(String(i));
    }
    return nums.join('\n');
  }, [activeTab]);

  const tabLiveDiff = useMemo(() => {
    if (!activeTab || !activeTab.showDiff) return null;
    return computeUnifiedDiff(
      activeTab.relativePath,
      activeTab.savedContent,
      activeTab.draftContent,
      'modify'
    );
  }, [activeTab]);

  if (!workspace) {
    return (
      <div className="welcome-stage">
        <div className="welcome-container">
          <div className="zuro-runtime-tag" style={{ display: 'inline-block', marginBottom: 10 }}>
            {t.runtimeBadge}
          </div>
          <h1 style={{ margin: '0 0 8px 0', fontSize: 22, fontWeight: 700 }}>{t.welcomeTitle}</h1>
          <p style={{ margin: 0, color: 'var(--text-secondary)', maxWidth: 620 }}>{t.welcomeSubtitle}</p>

          <div className="welcome-cards">
            <button type="button" className="welcome-card" onClick={onOpenFolderModal}>
              <FolderOpen size={20} style={{ color: 'var(--accent-primary)' }} />
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>{t.openFolder}</div>
              <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{t.openFolderDesc}</div>
            </button>

            <button type="button" className="welcome-card" onClick={onCreateProjectModal}>
              <FolderPlus size={20} style={{ color: 'var(--accent-primary)' }} />
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>{t.createProject}</div>
              <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{t.createProjectDesc}</div>
            </button>

            <button type="button" className="welcome-card" onClick={onOpenProviderDrawer}>
              <KeyRound size={20} style={{ color: 'var(--accent-primary)' }} />
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>{t.configureProvider}</div>
              <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{t.configureProviderDesc}</div>
            </button>
          </div>

          <div style={{ marginTop: 26 }}>
            <div style={{ fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>
              {t.recentWorkspaces}
            </div>
            {recentWorkspaces.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{t.noRecentWorkspaces}</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {recentWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    className="card-box"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer',
                      textAlign: 'start'
                    }}
                    onClick={() => onOpenRecentWorkspace(ws.rootPath)}
                  >
                    <span style={{ fontWeight: 600 }}>{ws.name}</span>
                    <span className="code-ltr" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                      {ws.rootPath}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const updateCursorFromElement = (el: HTMLTextAreaElement): void => {
    const upto = el.value.slice(0, el.selectionStart ?? 0);
    const lines = upto.split('\n');
    const line = lines.length;
    const col = (lines[lines.length - 1]?.length ?? 0) + 1;
    onCursorChange(line, col);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="editor-tabs-bar">
        {tabs.map((tab) => {
          const isDirty = tab.draftContent !== tab.savedContent;
          const isActive = !inspectedDiff && activeTabPath === tab.relativePath;
          return (
            <div
              key={tab.relativePath}
              className={`editor-tab ${isActive ? 'active' : ''}`}
              role="tab"
              tabIndex={0}
              aria-selected={isActive}
              onClick={() => {
                onCloseInspectedDiff();
                onSelectTab(tab.relativePath);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onCloseInspectedDiff();
                  onSelectTab(tab.relativePath);
                }
              }}
            >
              <FileCode2 size={13} />
              <span className="code-ltr">{tab.relativePath}</span>
              {isDirty && <span className="dirty-dot" title="Unsaved changes" />}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: 2 }}
                aria-label={`${t.closeTab} ${tab.relativePath}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.relativePath);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}

        {inspectedDiff && (
          <div className="editor-tab active" role="tab" aria-selected={true}>
            <GitCompare size={13} />
            <span className="code-ltr">Diff · {inspectedDiff.diff.filePath}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: 2 }}
              aria-label={t.closeTab}
              onClick={onCloseInspectedDiff}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>

      {inspectedDiff ? (
        <DiffViewer
          diff={inspectedDiff.diff}
          pendingApproval={inspectedDiff.approval}
          onResolveApproval={onResolveApproval}
          t={t}
        />
      ) : !activeTab ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            color: 'var(--text-muted)',
            padding: 24
          }}
        >
          <FileCode2 size={28} />
          <div style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>{t.noOpenFilesTitle}</div>
          <div style={{ fontSize: 12 }}>{t.noOpenFilesHint}</div>
        </div>
      ) : (
        <>
          <div className="editor-toolbar">
            <span className="code-ltr" style={{ color: 'var(--text-secondary)' }}>
              {workspace.name} / <strong>{activeTab.relativePath}</strong>
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onToggleTabDiff(activeTab.relativePath)}
              >
                <GitCompare size={13} />
                {t.viewDiff}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={activeTab.isBinary || activeTab.draftContent === activeTab.savedContent}
                onClick={() => void onSaveTab(activeTab.relativePath)}
              >
                <Save size={13} />
                {t.saveFile}
              </button>
            </div>
          </div>

          {activeTab.isBinary ? (
            <div style={{ padding: 20, color: 'var(--text-muted)' }}>
              Binary file cannot be edited as UTF-8 text.
            </div>
          ) : tabLiveDiff ? (
            <DiffViewer diff={tabLiveDiff} t={t} />
          ) : (
            <div className="editor-surface code-ltr">
              <div ref={gutterRef} className="editor-gutter" aria-hidden="true">
                <pre style={{ margin: 0, fontFamily: 'inherit' }}>{lineNumbersText}</pre>
              </div>
              <textarea
                className="editor-textarea"
                spellCheck={false}
                value={activeTab.draftContent}
                onChange={(e) => {
                  onUpdateDraft(activeTab.relativePath, e.target.value);
                  updateCursorFromElement(e.target);
                }}
                onClick={(e) => updateCursorFromElement(e.currentTarget)}
                onKeyUp={(e) => updateCursorFromElement(e.currentTarget)}
                onScroll={(e) => {
                  if (gutterRef.current) {
                    gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    if (activeTab.draftContent !== activeTab.savedContent) {
                      void onSaveTab(activeTab.relativePath);
                    }
                  } else if (e.key === 'Tab') {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const start = el.selectionStart ?? 0;
                    const end = el.selectionEnd ?? 0;
                    const next =
                      activeTab.draftContent.slice(0, start) + '  ' + activeTab.draftContent.slice(end);
                    onUpdateDraft(activeTab.relativePath, next);
                    requestAnimationFrame(() => {
                      el.selectionStart = start + 2;
                      el.selectionEnd = start + 2;
                    });
                  }
                }}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
};
