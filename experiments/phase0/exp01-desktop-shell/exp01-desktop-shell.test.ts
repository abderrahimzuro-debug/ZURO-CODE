import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  auditBidiLogicalCss,
  auditCandidateWindowConfig,
  auditTauriCapability,
  probeDesktopHostEnvironment,
  resolveDocumentDirection,
  resolveTheme,
  type CandidateTauriConfig,
  type TauriCapabilityManifest
} from './tauri-capability-validator.ts';

const here = dirname(fileURLToPath(import.meta.url));

describe('EXP-01: Desktop Shell Security Policy, Theme & Bidi Contracts (Portable Subset)', () => {
  it('accepts least-privilege candidate Tauri v2 capability manifest', () => {
    const raw = readFileSync(join(here, 'candidate-default-capability.json'), 'utf8');
    const manifest = JSON.parse(raw) as TauriCapabilityManifest;
    const audit = auditTauriCapability(manifest);
    assert.equal(audit.valid, true, `Unexpected violations: ${audit.violations.join('; ')}`);
  });

  it('rejects broad webview permissions and remote capability URLs that bypass Permission Engine', () => {
    const unsafeManifest: TauriCapabilityManifest = {
      identifier: 'unsafe',
      windows: ['*'],
      remote: { urls: ['https://example.com/*'] },
      permissions: ['core:default', 'fs:allow-write-file', 'shell:allow-execute', 'http:default']
    };
    const audit = auditTauriCapability(unsafeManifest);
    assert.equal(audit.valid, false);
    assert.ok(audit.violations.some((v) => v.includes('wildcard')));
    assert.ok(audit.violations.some((v) => v.includes('Remote URL')));
    assert.ok(audit.violations.some((v) => v.includes('fs:allow-write-file')));
    assert.ok(audit.violations.some((v) => v.includes('shell:allow-execute')));
  });

  it('enforces standard OS window frame, strict CSP, and local-only font policy', () => {
    const raw = readFileSync(join(here, 'candidate-window-config.json'), 'utf8');
    const config = JSON.parse(raw) as CandidateTauriConfig;
    const audit = auditCandidateWindowConfig(config);
    assert.equal(audit.valid, true, `Unexpected violations: ${audit.violations.join('; ')}`);

    const badConfig: CandidateTauriConfig = {
      productName: 'Zuro Code',
      app: {
        windows: [{ label: 'main', decorations: false }],
        security: {
          csp: "default-src 'self' 'unsafe-eval'; font-src https://fonts.googleapis.com; connect-src *"
        }
      }
    };
    const badAudit = auditCandidateWindowConfig(badConfig);
    assert.equal(badAudit.valid, false);
    assert.equal(badAudit.violations.length, 4);
  });

  it('resolves true document direction for English LTR and Arabic RTL and enforces CSS logical properties', () => {
    assert.deepEqual(resolveDocumentDirection('en'), { lang: 'en', dir: 'ltr' });
    assert.deepEqual(resolveDocumentDirection('ar'), { lang: 'ar', dir: 'rtl' });

    const logicalCss = `
      .nav-rail { border-inline-end: 1px solid var(--border-subtle); padding-inline-start: 12px; }
      .panel-title { text-align: start; margin-inline-end: 8px; }
      .code-surface { direction: ltr; text-align: left; /* bidi-physical-ok */ }
    `;
    assert.equal(auditBidiLogicalCss(logicalCss).valid, true);

    const brokenRtlCss = `
      .sidebar { border-right: 1px solid #333; padding-left: 16px; text-align: right; }
    `;
    const brokenAudit = auditBidiLogicalCss(brokenRtlCss);
    assert.equal(brokenAudit.valid, false);
    assert.equal(brokenAudit.violations.length, 3);
  });

  it('resolves dark-first theme preferences accurately', () => {
    assert.equal(resolveTheme('dark', true), 'dark');
    assert.equal(resolveTheme('light', false), 'light');
    assert.equal(resolveTheme('system', false), 'dark');
    assert.equal(resolveTheme('system', true), 'light');
  });

  it('truthfully reports whether current host can execute native Windows Tauri 2 build', () => {
    const probe = probeDesktopHostEnvironment();
    assert.equal(probe.platform, process.platform);
    if (process.platform !== 'win32') {
      assert.equal(probe.readyForWindowsTauriBuild, false);
      assert.ok(probe.missingRequirements.length > 0);
    }
  });
});
