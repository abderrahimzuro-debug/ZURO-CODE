import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  GitCompare,
  Globe,
  KeyRound,
  Moon,
  Monitor,
  Settings,
  Shield,
  Sun,
  Terminal
} from 'lucide-react';
import {
  PROVIDER_CATALOG,
  type AppSettingsSnapshot,
  type ApprovalRecord,
  type BootstrapStateSnapshot,
  type FileWriteAutonomyMode,
  type ProviderId,
  type ThemeMode,
  type UiLocale,
  type UnifiedDiffPreview
} from '@zuro-code/core';
import { AgentWorkspacePanel } from './components/AgentWorkspacePanel.tsx';
import { CodeEditorPane, type OpenEditorTab } from './components/CodeEditorPane.tsx';
import { ExplorerSidebar } from './components/ExplorerSidebar.tsx';
import { ProviderDrawer } from './components/ProviderDrawer.tsx';
import { TerminalOutputDrawer } from './components/TerminalOutputDrawer.tsx';
import { NewFileModal, WorkspaceDirectoryModal } from './components/WorkspaceModals.tsx';
import { UI_STRINGS } from './i18n/translations.ts';
import { HttpHostRuntimeClient } from './services/http-host-client.ts';

type DrawerTab = 'explorer' | 'changes' | 'providers' | 'settings';

export const App: React.FC = () => {
  const host = useMemo(() => new HttpHostRuntimeClient(), []);

  const [boot, setBoot] = useState<BootstrapStateSnapshot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('explorer');
  const [showTerminal, setShowTerminal] = useState(false);

  const [dirModalMode, setDirModalMode] = useState<'open' | 'create' | null>(null);
  const [showNewFileModal, setShowNewFileModal] = useState(false);

  const [tabs, setTabs] = useState<OpenEditorTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [inspectedDiff, setInspectedDiff] = useState<{
    diff: UnifiedDiffPreview;
    approval: ApprovalRecord | null;
  } | null>(null);

  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [taskFileWriteMode, setTaskFileWriteMode] = useState<FileWriteAutonomyMode>('ask_always');
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [toastError, setToastError] = useState<string | null>(null);

  const openTabsRef = useRef<OpenEditorTab[]>([]);
  openTabsRef.current = tabs;

  const refreshState = useCallback(
    async (convOverride?: string | null, syncCleanTabs = false): Promise<void> => {
      try {
        const effectiveConv = convOverride !== undefined ? convOverride : selectedConversationId;
        const snapshot = await host.getBootstrapState(effectiveConv);
        setBoot(snapshot);
        setBootError(null);
        if (snapshot.activeConversationId !== selectedConversationId && convOverride === undefined) {
          setSelectedConversationId(snapshot.activeConversationId);
        }

        if (syncCleanTabs && snapshot.activeWorkspace && openTabsRef.current.length > 0) {
          const wsId = snapshot.activeWorkspace.id;
          const updatedTabs = await Promise.all(
            openTabsRef.current.map(async (tab) => {
              if (tab.draftContent !== tab.savedContent) {
                return tab;
              }
              try {
                const disk = await host.readWorkspaceFile(wsId, tab.relativePath);
                return {
                  ...tab,
                  savedContent: disk.content,
                  draftContent: disk.content,
                  isBinary: disk.isBinary
                };
              } catch {
                return tab;
              }
            })
          );
          setTabs(updatedTabs);
        }
      } catch (err) {
        setBootError(err instanceof Error ? err.message : String(err));
      }
    },
    [host, selectedConversationId]
  );

  useEffect(() => {
    void refreshState(null);
  }, []);

  // Apply Dark / Light / System theme and EN LTR / AR RTL document direction
  useEffect(() => {
    if (!boot) return;
    const { themeMode, locale, defaultFileWriteAutonomy } = boot.settings;

    const applyTheme = (): void => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const resolved =
        themeMode === 'system' ? (prefersDark ? 'dark' : 'light') : themeMode;
      document.documentElement.setAttribute('data-theme', resolved);
    };

    applyTheme();
    document.documentElement.setAttribute('lang', locale);
    document.documentElement.setAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    setTaskFileWriteMode(defaultFileWriteAutonomy);

    if (themeMode === 'system') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (): void => applyTheme();
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
    return undefined;
  }, [boot?.settings.themeMode, boot?.settings.locale, boot?.settings.defaultFileWriteAutonomy]);

  // Poll while any agent task or command execution is active
  const hasLiveWork = useMemo(() => {
    if (!boot) return false;
    const activeTask = boot.tasks.some(
      (t) => t.status === 'running' || t.status === 'awaiting_approval'
    );
    const activeCmd = boot.commandExecutions.some(
      (c) => c.status === 'running' || c.status === 'awaiting_approval'
    );
    return activeTask || activeCmd;
  }, [boot]);

  useEffect(() => {
    if (!hasLiveWork) return undefined;
    const timer = window.setInterval(() => {
      void refreshState(selectedConversationId, true);
    }, 900);
    return () => window.clearInterval(timer);
  }, [hasLiveWork, refreshState, selectedConversationId]);

  const openFileInEditor = async (relativePath: string): Promise<void> => {
    if (!boot?.activeWorkspace) return;
    setInspectedDiff(null);
    const existing = tabs.find((tab) => tab.relativePath === relativePath);
    if (existing) {
      setActiveTabPath(relativePath);
      return;
    }
    try {
      const file = await host.readWorkspaceFile(boot.activeWorkspace.id, relativePath);
      const newTab: OpenEditorTab = {
        relativePath: file.relativePath,
        savedContent: file.content,
        draftContent: file.content,
        isBinary: file.isBinary,
        showDiff: false
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabPath(file.relativePath);
    } catch (err) {
      setToastError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveTab = async (relativePath: string): Promise<void> => {
    if (!boot?.activeWorkspace) return;
    const target = tabs.find((tab) => tab.relativePath === relativePath);
    if (!target) return;
    try {
      const saved = await host.saveWorkspaceFile(
        boot.activeWorkspace.id,
        relativePath,
        target.draftContent
      );
      setTabs((prev) =>
        prev.map((tab) =>
          tab.relativePath === relativePath
            ? { ...tab, savedContent: saved.file.content, draftContent: saved.file.content }
            : tab
        )
      );
      await refreshState(selectedConversationId);
    } catch (err) {
      setToastError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateSettings = async (patch: Partial<AppSettingsSnapshot>): Promise<void> => {
    await host.updateSettings(patch);
    await refreshState(selectedConversationId);
  };

  if (bootError && !boot) {
    return (
      <div style={{ padding: 32 }}>
        <h2 style={{ marginTop: 0 }}>Local Host Runtime Error</h2>
        <p className="status-ERROR" style={{ padding: 12, borderRadius: 6 }}>
          {bootError}
        </p>
        <button type="button" className="btn btn-primary" onClick={() => void refreshState(null)}>
          Retry Connection
        </button>
      </div>
    );
  }

  if (!boot) {
    return (
      <div style={{ padding: 32, color: 'var(--text-secondary)' }}>
        Connecting to ZURO CODE local development runtime...
      </div>
    );
  }

  const locale: UiLocale = boot.settings.locale;
  const t = UI_STRINGS[locale];
  const activeProvider = boot.providers[boot.settings.activeProviderId];
  const pendingApprovalCount = boot.pendingApprovals.filter((a) => a.status === 'pending').length;

  return (
    <div className="zuro-shell">
      {/* Header Bar */}
      <header className="zuro-header">
        <div className="zuro-brand-group">
          <span className="zuro-logo-mark" aria-hidden="true">
            <Cpu size={15} />
          </span>
          <span className="zuro-brand-title">{t.appName}</span>
          <span className="zuro-runtime-tag">{t.runtimeBadge}</span>

          <button type="button" className="btn btn-sm" onClick={() => setDirModalMode('open')}>
            <FolderOpen size={13} />
            {t.openFolder}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setDirModalMode('create')}>
            <FolderPlus size={13} />
            {t.createProject}
          </button>
        </div>

        <div className="zuro-header-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setDrawerTab('providers')}
            title={t.providerPanelTitle}
          >
            <KeyRound size={13} />
            <span>{PROVIDER_CATALOG[activeProvider.providerId].displayName}</span>
            <span className={`status-pill status-${activeProvider.status}`}>
              {activeProvider.status}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowTerminal((v) => !v)}
          >
            <Terminal size={13} />
            {t.terminalToggle}
          </button>

          {/* Theme Switcher: Dark / Light / System */}
          <div style={{ display: 'inline-flex', gap: 2 }}>
            {(
              [
                { id: 'dark', icon: Moon, label: t.themeDark },
                { id: 'light', icon: Sun, label: t.themeLight },
                { id: 'system', icon: Monitor, label: t.themeSystem }
              ] as ReadonlyArray<{ id: ThemeMode; icon: typeof Moon; label: string }>
            ).map((item) => {
              const Icon = item.icon;
              const active = boot.settings.themeMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}`}
                  title={item.label}
                  aria-label={item.label}
                  onClick={() => void handleUpdateSettings({ themeMode: item.id })}
                >
                  <Icon size={13} />
                </button>
              );
            })}
          </div>

          {/* Language Switcher: English LTR / Arabic RTL */}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              void handleUpdateSettings({ locale: locale === 'en' ? 'ar' : 'en' })
            }
          >
            <Globe size={13} />
            {locale === 'en' ? 'العربية (RTL)' : 'English (LTR)'}
          </button>
        </div>
      </header>

      {/* Main 4-Column Workbench */}
      <div className="zuro-body">
        {/* Activity Navigation Rail */}
        <nav className="zuro-rail" aria-label="Workspace Navigation">
          <button
            type="button"
            className={`rail-btn ${drawerTab === 'explorer' ? 'active' : ''}`}
            title={t.navExplorer}
            aria-label={t.navExplorer}
            onClick={() => setDrawerTab('explorer')}
          >
            <FolderTree size={19} />
          </button>

          <button
            type="button"
            className={`rail-btn ${drawerTab === 'changes' ? 'active' : ''}`}
            title={t.navChanges}
            aria-label={t.navChanges}
            onClick={() => setDrawerTab('changes')}
          >
            <GitCompare size={19} />
            {pendingApprovalCount > 0 && (
              <span className="rail-badge">{pendingApprovalCount}</span>
            )}
          </button>

          <button
            type="button"
            className={`rail-btn ${drawerTab === 'providers' ? 'active' : ''}`}
            title={t.navProviders}
            aria-label={t.navProviders}
            onClick={() => setDrawerTab('providers')}
          >
            <KeyRound size={19} />
          </button>

          <button
            type="button"
            className={`rail-btn ${drawerTab === 'settings' ? 'active' : ''}`}
            title={t.navSettings}
            aria-label={t.navSettings}
            onClick={() => setDrawerTab('settings')}
          >
            <Settings size={19} />
          </button>
        </nav>

        {/* Contextual Side Drawer */}
        <section className="zuro-drawer">
          {drawerTab === 'explorer' && (
            <ExplorerSidebar
              workspace={boot.activeWorkspace}
              files={boot.workspaceFiles}
              activeFilePath={activeTabPath}
              onSelectFile={(rel) => void openFileInEditor(rel)}
              onRequestNewFile={() => setShowNewFileModal(true)}
              onRefreshFiles={() => void refreshState(selectedConversationId, true)}
              onDeleteFile={(rel) => {
                if (!boot.activeWorkspace) return;
                void host
                  .deleteWorkspaceFile(boot.activeWorkspace.id, rel)
                  .then((res) => {
                    setTabs((prev) => prev.filter((tab) => tab.relativePath !== rel));
                    if (activeTabPath === rel) {
                      setActiveTabPath(null);
                    }
                    setInspectedDiff({ diff: res.diff, approval: null });
                    return refreshState(selectedConversationId);
                  })
                  .catch((err) => setToastError(err instanceof Error ? err.message : String(err)));
              }}
              onSearchFiles={(q) =>
                boot.activeWorkspace
                  ? host.searchWorkspaceFiles(boot.activeWorkspace.id, q)
                  : Promise.resolve([])
              }
              onOpenFolderModal={() => setDirModalMode('open')}
              onCreateProjectModal={() => setDirModalMode('create')}
              t={t}
            />
          )}

          {drawerTab === 'providers' && (
            <ProviderDrawer
              providers={boot.providers}
              settings={boot.settings}
              locale={locale}
              onStageKey={async (pid: ProviderId, key: string) => {
                await host.stageProviderKey(pid, key);
                await refreshState(selectedConversationId);
              }}
              onClearKey={async (pid: ProviderId) => {
                await host.clearProviderKey(pid);
                await refreshState(selectedConversationId);
              }}
              onValidate={async (pid: ProviderId, modelId?: string) => {
                await host.validateProviderConnection(pid, modelId);
                await refreshState(selectedConversationId);
              }}
              onUpdatePrefs={async (pid, prefs) => {
                await host.setProviderPreferences(pid, prefs);
                await refreshState(selectedConversationId);
              }}
              onUpdateSettings={handleUpdateSettings}
              t={t}
            />
          )}

          {drawerTab === 'changes' && (
            <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div className="panel-header">
                <span>{t.navChanges}</span>
              </div>
              <div className="panel-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {boot.pendingApprovals.length === 0 && boot.recentDiffs.length === 0 ? (
                  <div style={{ color: 'var(--text-muted)' }}>{t.changesEmpty}</div>
                ) : (
                  <>
                    {boot.pendingApprovals.map((app) => (
                      <div key={app.id} className="card-box">
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <span style={{ fontWeight: 600, fontSize: 12 }}>{app.summary}</span>
                          <span
                            className={`status-pill status-${
                              app.status === 'approved'
                                ? 'CONNECTED'
                                : app.status === 'rejected'
                                  ? 'ERROR'
                                  : 'VALIDATING'
                            }`}
                          >
                            {app.status}
                          </span>
                        </div>
                        {app.diffPreview && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ marginTop: 6 }}
                            onClick={() =>
                              setInspectedDiff({
                                diff: app.diffPreview!,
                                approval: app.status === 'pending' ? app : null
                              })
                            }
                          >
                            <GitCompare size={12} />
                            {t.reviewDiffBtn}
                          </button>
                        )}
                      </div>
                    ))}
                    {boot.recentDiffs.map((diff, idx) => (
                      <button
                        key={`${diff.filePath}-${idx}`}
                        type="button"
                        className="card-box"
                        style={{ cursor: 'pointer', textAlign: 'start' }}
                        onClick={() => setInspectedDiff({ diff, approval: null })}
                      >
                        <div className="code-ltr" style={{ fontWeight: 600 }}>
                          {diff.filePath}
                        </div>
                        <div className="code-ltr" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          {diff.operation.toUpperCase()} · +{diff.additions} / -{diff.deletions}
                        </div>
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}

          {drawerTab === 'settings' && (
            <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div className="panel-header">
                <span>{t.settingsTitle}</span>
              </div>
              <div className="panel-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="card-box">
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>Host Runtime</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Local Node.js TypeScript Host ({boot.runtime.platform} · {boot.runtime.nodeVersion})
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                    Native Windows Tauri 2 + WebView2 packaging, Windows Credential Manager, and
                    ARCH-001..ARCH-006 remain Proposed and scheduled for Phase 1B validation.
                  </div>
                </div>

                <div className="card-box">
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Default File Write Policy</div>
                  <select
                    className="select-field"
                    value={boot.settings.defaultFileWriteAutonomy}
                    onChange={(e) =>
                      void handleUpdateSettings({
                        defaultFileWriteAutonomy: e.target.value as FileWriteAutonomyMode
                      })
                    }
                  >
                    <option value="ask_always">{t.autonomyAskAlways}</option>
                    <option value="allow_for_task">{t.autonomyAllowTask}</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Center Editor + Diff + Optional Terminal */}
        <main className="zuro-center">
          {toastError && (
            <div
              className="status-ERROR"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '6px 12px',
                borderBottom: '1px solid var(--border-subtle)'
              }}
            >
              <span>{toastError}</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setToastError(null)}
              >
                Dismiss
              </button>
            </div>
          )}

          <CodeEditorPane
            workspace={boot.activeWorkspace}
            recentWorkspaces={boot.recentWorkspaces}
            tabs={tabs}
            activeTabPath={activeTabPath}
            inspectedDiff={inspectedDiff}
            onSelectTab={(rel) => setActiveTabPath(rel)}
            onCloseTab={(rel) => {
              setTabs((prev) => prev.filter((tab) => tab.relativePath !== rel));
              if (activeTabPath === rel) {
                const remaining = tabs.filter((tab) => tab.relativePath !== rel);
                setActiveTabPath(remaining[remaining.length - 1]?.relativePath ?? null);
              }
            }}
            onUpdateDraft={(rel, next) =>
              setTabs((prev) =>
                prev.map((tab) =>
                  tab.relativePath === rel ? { ...tab, draftContent: next } : tab
                )
              )
            }
            onSaveTab={handleSaveTab}
            onToggleTabDiff={(rel) =>
              setTabs((prev) =>
                prev.map((tab) =>
                  tab.relativePath === rel ? { ...tab, showDiff: !tab.showDiff } : tab
                )
              )
            }
            onCloseInspectedDiff={() => setInspectedDiff(null)}
            onResolveApproval={(appId, decision) => {
              void host.resolveApproval(appId, decision).then(async () => {
                setInspectedDiff(null);
                await refreshState(selectedConversationId, true);
              });
            }}
            onCursorChange={(line, col) => setCursorPos({ line, col })}
            onOpenFolderModal={() => setDirModalMode('open')}
            onCreateProjectModal={() => setDirModalMode('create')}
            onOpenProviderDrawer={() => setDrawerTab('providers')}
            onOpenRecentWorkspace={(rootPath) => {
              void host.openWorkspace(rootPath).then(async () => {
                setTabs([]);
                setActiveTabPath(null);
                setSelectedConversationId(null);
                await refreshState(null);
              });
            }}
            t={t}
          />

          {showTerminal && (
            <TerminalOutputDrawer
              workspace={boot.activeWorkspace}
              executions={boot.commandExecutions}
              onProposeCommand={async (cmd) => {
                if (!boot.activeWorkspace) return;
                await host.requestCommandExecution(boot.activeWorkspace.id, cmd, '.');
                await refreshState(selectedConversationId);
              }}
              onCancelCommand={async (execId) => {
                await host.cancelCommandExecution(execId);
                await refreshState(selectedConversationId);
              }}
              onClose={() => setShowTerminal(false)}
              t={t}
            />
          )}
        </main>

        {/* Right Agent Workspace */}
        <AgentWorkspacePanel
          workspace={boot.activeWorkspace}
          settings={boot.settings}
          providers={boot.providers}
          conversations={boot.conversations}
          activeConversationId={boot.activeConversationId}
          messages={boot.messages}
          tasks={boot.tasks}
          pendingApprovals={boot.pendingApprovals}
          taskFileWriteMode={taskFileWriteMode}
          onChangeTaskFileWriteMode={setTaskFileWriteMode}
          onSelectConversation={(convId) => {
            setSelectedConversationId(convId);
            void refreshState(convId);
          }}
          onUpdateSettings={handleUpdateSettings}
          onStartTask={async (promptText) => {
            if (!boot.activeWorkspace) return;
            const started = await host.startAgentTask({
              workspaceId: boot.activeWorkspace.id,
              conversationId: selectedConversationId,
              prompt: promptText,
              providerId: boot.settings.activeProviderId,
              modelId: activeProvider.selectedModelId,
              reasoningLevel: boot.settings.reasoningLevel,
              fileWriteMode: taskFileWriteMode
            });
            setSelectedConversationId(started.conversationId);
            await refreshState(started.conversationId, true);
          }}
          onCancelTask={async (taskId) => {
            await host.cancelAgentTask(taskId);
            await refreshState(selectedConversationId, true);
          }}
          onResolveApproval={async (approvalId, decision) => {
            await host.resolveApproval(approvalId, decision);
            if (inspectedDiff?.approval?.id === approvalId) {
              setInspectedDiff(null);
            }
            await refreshState(selectedConversationId, true);
          }}
          onInspectDiff={(diff, approval) => setInspectedDiff({ diff, approval })}
          onOpenProviderConfig={() => setDrawerTab('providers')}
          t={t}
        />
      </div>

      {/* Bottom Status Bar */}
      <footer className="zuro-statusbar">
        <div className="statusbar-group">
          <span className="code-ltr">
            {boot.activeWorkspace ? boot.activeWorkspace.rootPath : t.statusNoWorkspace}
          </span>
          {boot.activeWorkspace?.gitBranch && (
            <span className="code-ltr" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <GitBranch size={12} />
              {boot.activeWorkspace.gitBranch}
            </span>
          )}
          {activeTabPath && (
            <span className="code-ltr">
              Ln {cursorPos.line}, Col {cursorPos.col} · UTF-8
            </span>
          )}
        </div>

        <div className="statusbar-group">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Shield size={12} />
            {taskFileWriteMode === 'allow_for_task' ? 'Write: Task Allowed' : 'Write: Ask Always'}
          </span>
          <span>{t.statusKeysEphemeral}</span>
          {boot.settings.localOnlyMode && (
            <span className="status-pill status-UNAVAILABLE">LOCAL-ONLY</span>
          )}
          <span className={`status-pill status-${activeProvider.status}`}>
            {activeProvider.providerId.toUpperCase()}: {activeProvider.status}
          </span>
        </div>
      </footer>

      {dirModalMode && (
        <WorkspaceDirectoryModal
          mode={dirModalMode}
          host={host}
          onClose={() => setDirModalMode(null)}
          onSelectOpen={async (folderPath) => {
            await host.openWorkspace(folderPath);
            setTabs([]);
            setActiveTabPath(null);
            setInspectedDiff(null);
            setSelectedConversationId(null);
            await refreshState(null);
          }}
          onSelectCreate={async (parentPath, folderName) => {
            await host.createProject(parentPath, folderName);
            setTabs([]);
            setActiveTabPath(null);
            setInspectedDiff(null);
            setSelectedConversationId(null);
            await refreshState(null);
          }}
          t={t}
        />
      )}

      {showNewFileModal && boot.activeWorkspace && (
        <NewFileModal
          onClose={() => setShowNewFileModal(false)}
          onCreateFile={async (relPath) => {
            if (!boot.activeWorkspace) return;
            await host.createWorkspaceFile(boot.activeWorkspace.id, relPath, '');
            await refreshState(selectedConversationId);
            await openFileInEditor(relPath);
          }}
          t={t}
        />
      )}
    </div>
  );
};
