import React, { useEffect, useState } from 'react';
import { ArrowUp, Folder, FolderPlus, FilePlus2, X } from 'lucide-react';
import type { DirectoryBrowseResult, ZuroHostRuntimePort } from '@zuro-code/core';
import type { UiDictionary } from '../i18n/translations.ts';

interface OpenFolderModalProps {
  mode: 'open' | 'create';
  host: ZuroHostRuntimePort;
  onClose: () => void;
  onSelectOpen: (folderPath: string) => Promise<void>;
  onSelectCreate: (parentPath: string, folderName: string) => Promise<void>;
  t: UiDictionary;
}

export const WorkspaceDirectoryModal: React.FC<OpenFolderModalProps> = ({
  mode,
  host,
  onClose,
  onSelectOpen,
  onSelectCreate,
  t
}) => {
  const [browseState, setBrowseState] = useState<DirectoryBrowseResult | null>(null);
  const [manualPath, setManualPath] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDirectory = async (target?: string): Promise<void> => {
    setError(null);
    try {
      const res = await host.browseDirectories(target);
      setBrowseState(res);
      setManualPath(res.currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void loadDirectory();
  }, []);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'open') {
        await onSelectOpen(manualPath.trim());
      } else {
        await onSelectCreate(manualPath.trim(), newFolderName.trim());
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="modal-dialog" onSubmit={(e) => void handleSubmit(e)}>
        <div className="panel-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            {mode === 'open' ? <Folder size={15} /> : <FolderPlus size={15} />}
            {mode === 'open' ? t.openFolder : t.createProject}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t.cancelModal}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div>
            <label style={{ display: 'block', marginBottom: 5, color: 'var(--text-secondary)' }}>
              {t.folderPathLabel}
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                className="input-field code-ltr"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                required
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void loadDirectory(manualPath)}
              >
                Browse
              </button>
            </div>
          </div>

          {mode === 'create' && (
            <div>
              <label style={{ display: 'block', marginBottom: 5, color: 'var(--text-secondary)' }}>
                {t.projectNameLabel}
              </label>
              <input
                type="text"
                className="input-field code-ltr"
                placeholder="my-zuro-project"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                autoFocus
                required
              />
            </div>
          )}

          <div
            style={{
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              maxHeight: 220,
              overflowY: 'auto',
              background: 'var(--bg-canvas)',
              padding: 6
            }}
          >
            {browseState?.parentPath && (
              <button
                type="button"
                className="tree-row"
                onClick={() => void loadDirectory(browseState.parentPath ?? undefined)}
              >
                <span className="tree-row-main">
                  <ArrowUp size={14} />
                  <span>{t.browseParent}</span>
                </span>
              </button>
            )}
            {browseState?.directories.map((dir) => (
              <button
                key={dir.fullPath}
                type="button"
                className="tree-row"
                onClick={() => void loadDirectory(dir.fullPath)}
              >
                <span className="tree-row-main">
                  <Folder size={14} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
                  <span className="tree-label code-ltr">{dir.name}</span>
                </span>
              </button>
            ))}
            {browseState && browseState.directories.length === 0 && (
              <div style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12 }}>
                No subdirectories inside this folder.
              </div>
            )}
          </div>

          {error && (
            <div className="status-ERROR" style={{ padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
              {error}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            {t.cancelModal}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {mode === 'open' ? t.confirmOpen : t.confirmCreate}
          </button>
        </div>
      </form>
    </div>
  );
};

interface NewFileModalProps {
  onClose: () => void;
  onCreateFile: (relativePath: string) => Promise<void>;
  t: UiDictionary;
}

export const NewFileModal: React.FC<NewFileModalProps> = ({ onClose, onCreateFile, t }) => {
  const [relativePath, setRelativePath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onCreateFile(relativePath.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="modal-dialog" style={{ maxWidth: 440 }} onSubmit={(e) => void handleSubmit(e)}>
        <div className="panel-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <FilePlus2 size={15} />
            {t.newFile}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t.cancelModal}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <label style={{ display: 'block', color: 'var(--text-secondary)' }}>{t.filePathLabel}</label>
          <input
            type="text"
            className="input-field code-ltr"
            placeholder="src/main.ts"
            value={relativePath}
            onChange={(e) => setRelativePath(e.target.value)}
            autoFocus
            required
          />
          {error && (
            <div className="status-ERROR" style={{ padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
              {error}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            {t.cancelModal}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {t.confirmNewFile}
          </button>
        </div>
      </form>
    </div>
  );
};
