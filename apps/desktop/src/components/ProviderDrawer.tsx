import React, { useState } from 'react';
import { ExternalLink, KeyRound, ShieldAlert, ShieldCheck, Trash2, Zap } from 'lucide-react';
import {
  PROVIDER_CATALOG,
  type AppSettingsSnapshot,
  type ProviderId,
  type ProviderStateSnapshot,
  type UiLocale
} from '@zuro-code/core';
import type { UiDictionary } from '../i18n/translations.ts';

interface ProviderDrawerProps {
  providers: Readonly<Record<ProviderId, ProviderStateSnapshot>>;
  settings: AppSettingsSnapshot;
  locale: UiLocale;
  onStageKey: (providerId: ProviderId, rawKey: string) => Promise<void>;
  onClearKey: (providerId: ProviderId) => Promise<void>;
  onValidate: (providerId: ProviderId, modelId?: string) => Promise<void>;
  onUpdatePrefs: (
    providerId: ProviderId,
    prefs: { privacyAcknowledged?: boolean; selectedModelId?: string }
  ) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettingsSnapshot>) => Promise<void>;
  t: UiDictionary;
}

const PROVIDER_IDS: ReadonlyArray<ProviderId> = ['gemini', 'groq'];

export const ProviderDrawer: React.FC<ProviderDrawerProps> = ({
  providers,
  settings,
  locale,
  onStageKey,
  onClearKey,
  onValidate,
  onUpdatePrefs,
  onUpdateSettings,
  t
}) => {
  const [keyDrafts, setKeyDrafts] = useState<Record<ProviderId, string>>({
    gemini: '',
    groq: ''
  });
  const [busyProvider, setBusyProvider] = useState<ProviderId | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleStage = async (providerId: ProviderId): Promise<void> => {
    const raw = keyDrafts[providerId].trim();
    if (!raw) return;
    setBusyProvider(providerId);
    setActionError(null);
    try {
      await onStageKey(providerId, raw);
      setKeyDrafts((prev) => ({ ...prev, [providerId]: '' }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyProvider(null);
    }
  };

  const handleValidate = async (providerId: ProviderId): Promise<void> => {
    setBusyProvider(providerId);
    setActionError(null);
    try {
      await onValidate(providerId, providers[providerId].selectedModelId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyProvider(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="panel-header">
        <span>{t.providerPanelTitle}</span>
      </div>

      <div className="panel-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div
          className="card-box"
          style={{
            borderColor: 'rgba(59, 130, 246, 0.35)',
            background: 'var(--accent-soft)',
            fontSize: 11.5
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 4 }}>
            <ShieldAlert size={14} />
            <span>{t.statusKeysEphemeral}</span>
          </div>
          <div style={{ color: 'var(--text-secondary)' }}>{t.sessionMemoryNotice}</div>
        </div>

        <label
          className="card-box"
          style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={settings.localOnlyMode}
            onChange={(e) => void onUpdateSettings({ localOnlyMode: e.target.checked })}
            style={{ marginTop: 3 }}
          />
          <div>
            <div style={{ fontWeight: 600, fontSize: 12 }}>{t.localOnlyModeLabel}</div>
            <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>{t.localOnlyModeDesc}</div>
          </div>
        </label>

        {actionError && (
          <div className="status-ERROR" style={{ padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
            {actionError}
          </div>
        )}

        {PROVIDER_IDS.map((pid) => {
          const snap = providers[pid];
          const cat = PROVIDER_CATALOG[pid];
          const isBusy = busyProvider === pid || snap.status === 'VALIDATING';

          return (
            <div key={pid} className="card-box" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 700, fontSize: 12.5 }}>{cat.displayName}</span>
                <span className={`status-pill status-${snap.status}`}>{snap.status}</span>
              </div>

              <div style={{ display: 'flex', gap: 10, fontSize: 11 }}>
                <a
                  href={cat.officialKeyPortalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--accent-primary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                >
                  API Keys <ExternalLink size={11} />
                </a>
                <a
                  href={cat.officialDocsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--accent-primary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                >
                  Official Docs <ExternalLink size={11} />
                </a>
              </div>

              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {snap.hasSessionKey ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <KeyRound size={12} />
                    {snap.status === 'CONNECTED'
                      ? `SHA-256 prefix: ${snap.keyFingerprintPrefix} (${snap.lastLatencyMs ?? '?'}ms)`
                      : `${t.keyStagedUnvalidated} · ${snap.keyFingerprintPrefix}`}
                  </span>
                ) : (
                  <span>{t.noKeyEntered}</span>
                )}
              </div>

              <div style={{ display: 'flex', gap: 5 }}>
                <input
                  type="password"
                  className="input-field code-ltr"
                  placeholder={t.apiKeyPlaceholder}
                  value={keyDrafts[pid]}
                  onChange={(e) => setKeyDrafts((prev) => ({ ...prev, [pid]: e.target.value }))}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isBusy || keyDrafts[pid].trim().length < 8}
                  onClick={() => void handleStage(pid)}
                >
                  {t.stageKeyBtn}
                </button>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>
                  {t.modelLabel}
                </label>
                <select
                  className="select-field code-ltr"
                  value={
                    cat.models.some((m) => m.id === snap.selectedModelId) ? snap.selectedModelId : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      void onUpdatePrefs(pid, { selectedModelId: e.target.value });
                    }
                  }}
                >
                  {cat.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.id})
                    </option>
                  ))}
                  <option value="__custom__">Custom Model ID</option>
                </select>
                <input
                  type="text"
                  className="input-field code-ltr"
                  style={{ marginTop: 5, fontSize: 11.5 }}
                  value={snap.selectedModelId}
                  placeholder={t.customModelPlaceholder}
                  onChange={(e) => void onUpdatePrefs(pid, { selectedModelId: e.target.value })}
                />
              </div>

              <div
                style={{
                  padding: '7px 9px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 11,
                  color: 'var(--text-secondary)'
                }}
              >
                {locale === 'ar' ? cat.privacyNoticeAr : cat.privacyNoticeEn}
              </div>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 11.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={snap.privacyAcknowledged}
                  onChange={(e) => void onUpdatePrefs(pid, { privacyAcknowledged: e.target.checked })}
                  style={{ marginTop: 2 }}
                />
                <span>
                  <ShieldCheck
                    size={12}
                    style={{ display: 'inline', verticalAlign: 'middle', marginInlineEnd: 4 }}
                  />
                  {t.privacyAckLabel}
                </span>
              </label>

              {snap.lastErrorMessage && (
                <div
                  className={`status-${snap.status}`}
                  style={{ padding: '6px 8px', borderRadius: 'var(--radius-sm)', fontSize: 11 }}
                >
                  {snap.lastErrorMessage}
                </div>
              )}

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={isBusy || !snap.hasSessionKey || settings.localOnlyMode}
                  onClick={() => void handleValidate(pid)}
                >
                  <Zap size={12} />
                  {t.validateBtn}
                </button>
                {snap.hasSessionKey && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={isBusy}
                    onClick={() => void onClearKey(pid)}
                  >
                    <Trash2 size={12} />
                    {t.clearKeyBtn}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
