import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  Trash2
} from 'lucide-react';
import type { WorkspaceFileNode, WorkspaceRecord, WorkspaceSearchMatch } from '@zuro-code/core';
import type { UiDictionary } from '../i18n/translations.ts';

interface ExplorerSidebarProps {
  workspace: WorkspaceRecord | null;
  files: ReadonlyArray<WorkspaceFileNode>;
  activeFilePath: string | null;
  onSelectFile: (relativePath: string) => void;
  onRequestNewFile: () => void;
  onRefreshFiles: () => void;
  onDeleteFile: (relativePath: string) => void;
  onSearchFiles: (query: string) => Promise<ReadonlyArray<WorkspaceSearchMatch>>;
  onOpenFolderModal: () => void;
  onCreateProjectModal: () => void;
  t: UiDictionary;
}

export const ExplorerSidebar: React.FC<ExplorerSidebarProps> = ({
  workspace,
  files,
  activeFilePath,
  onSelectFile,
  onRequestNewFile,
  onRefreshFiles,
  onDeleteFile,
  onSearchFiles,
  onOpenFolderModal,
  onCreateProjectModal,
  t
}) => {
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ReadonlyArray<WorkspaceSearchMatch> | null>(null);
  const [searching, setSearching] = useState(false);

  const toggleDir = (relPath: string): void => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) {
        next.delete(relPath);
      } else {
        next.add(relPath);
      }
      return next;
    });
  };

  const handleSearch = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    try {
      const res = await onSearchFiles(q);
      setSearchResults(res);
    } finally {
      setSearching(false);
    }
  };

  const renderNodes = (nodes: ReadonlyArray<WorkspaceFileNode>, depth: number): React.ReactNode => {
    return (
      <ul className="tree-list">
        {nodes.map((node) => {
          const indentPx = 8 + depth * 14;
          if (node.kind === 'directory') {
            const isOpen = expandedDirs.has(node.relativePath);
            return (
              <li key={node.relativePath}>
                <button
                  type="button"
                  className="tree-row"
                  style={{ paddingInlineStart: indentPx }}
                  onClick={() => toggleDir(node.relativePath)}
                >
                  <span className="tree-row-main">
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {isOpen ? (
                      <FolderOpen size={14} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
                    ) : (
                      <Folder size={14} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
                    )}
                    <span className="tree-label code-ltr">{node.name}</span>
                  </span>
                </button>
                {isOpen && node.children && renderNodes(node.children, depth + 1)}
              </li>
            );
          }

          const isSelected = activeFilePath === node.relativePath;
          return (
            <li key={node.relativePath} style={{ display: 'flex', alignItems: 'center' }}>
              <button
                type="button"
                className={`tree-row ${isSelected ? 'selected' : ''}`}
                style={{ paddingInlineStart: indentPx + 14 }}
                onClick={() => onSelectFile(node.relativePath)}
              >
                <span className="tree-row-main">
                  <FileCode2 size={14} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                  <span className="tree-label code-ltr">{node.name}</span>
                </span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                title={t.deleteFileConfirm}
                aria-label={`${t.deleteFileConfirm} ${node.relativePath}`}
                onClick={() => {
                  if (window.confirm(`${t.deleteFileConfirm}\n\n${node.relativePath}`)) {
                    onDeleteFile(node.relativePath);
                  }
                }}
              >
                <Trash2 size={12} />
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="panel-header">
        <span>{workspace ? workspace.name : t.explorerTitle}</span>
        {workspace && (
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title={t.newFile}
              aria-label={t.newFile}
              onClick={onRequestNewFile}
            >
              <FilePlus2 size={14} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title={t.refreshFiles}
              aria-label={t.refreshFiles}
              onClick={onRefreshFiles}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        )}
      </div>

      {!workspace ? (
        <div className="panel-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ color: 'var(--text-muted)' }}>{t.noWorkspaceSelected}</div>
          <button type="button" className="btn btn-primary" onClick={onOpenFolderModal}>
            <FolderOpen size={14} />
            {t.openFolder}
          </button>
          <button type="button" className="btn" onClick={onCreateProjectModal}>
            <Folder size={14} />
            {t.createProject}
          </button>
        </div>
      ) : (
        <>
          <form
            onSubmit={(e) => void handleSearch(e)}
            style={{ padding: '8px 10px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', gap: 5 }}
          >
            <input
              type="search"
              className="input-field"
              placeholder={t.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (e.target.value.trim() === '') {
                  setSearchResults(null);
                }
              }}
            />
            <button type="submit" className="btn btn-sm" disabled={searching} aria-label="Search">
              <Search size={13} />
            </button>
          </form>

          <div className="panel-scroll">
            {searchResults !== null ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {searchResults.length} matches
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setSearchResults(null)}
                  >
                    Clear
                  </button>
                </div>
                {searchResults.map((m, idx) => (
                  <button
                    key={`${m.relativePath}-${m.lineNumber}-${idx}`}
                    type="button"
                    className="card-box"
                    style={{ cursor: 'pointer', textAlign: 'start' }}
                    onClick={() => onSelectFile(m.relativePath)}
                  >
                    <div className="code-ltr" style={{ fontWeight: 600, fontSize: 11.5 }}>
                      {m.relativePath}:{m.lineNumber}
                    </div>
                    <div
                      className="code-ltr"
                      style={{
                        color: 'var(--text-secondary)',
                        fontSize: 11,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {m.linePreview}
                    </div>
                  </button>
                ))}
              </div>
            ) : files.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 6 }}>
                <div style={{ color: 'var(--text-muted)' }}>{t.emptyFolderNotice}</div>
                <button type="button" className="btn btn-sm" onClick={onRequestNewFile}>
                  <FilePlus2 size={13} />
                  {t.newFile}
                </button>
              </div>
            ) : (
              renderNodes(files, 0)
            )}
          </div>
        </>
      )}
    </div>
  );
};
