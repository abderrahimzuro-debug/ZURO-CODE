import { execFileSync } from 'node:child_process';

export interface TauriCapabilityManifest {
  identifier: string;
  description?: string;
  local?: boolean;
  windows?: string[];
  permissions: string[];
  remote?: {
    urls?: string[];
  };
}

export interface CandidateTauriConfig {
  productName: string;
  app: {
    windows: Array<{
      label: string;
      decorations?: boolean;
      minWidth?: number;
      minHeight?: number;
    }>;
    security?: {
      csp?: string | null;
    };
  };
}

export interface PolicyAuditResult {
  valid: boolean;
  violations: string[];
}

const FORBIDDEN_TAURI_PERMISSIONS = new Set([
  '*',
  'core:allow-all',
  'fs:default',
  'fs:allow-all',
  'fs:allow-read-dir',
  'fs:allow-write-file',
  'fs:allow-remove',
  'shell:default',
  'shell:allow-execute',
  'shell:allow-spawn',
  'shell:allow-open',
  'http:default',
  'http:allow-fetch'
]);

export function auditTauriCapability(manifest: TauriCapabilityManifest): PolicyAuditResult {
  const violations: string[] = [];

  if (!manifest.identifier || manifest.identifier.trim().length === 0) {
    violations.push('Capability identifier must be non-empty.');
  }

  if (!Array.isArray(manifest.windows) || manifest.windows.length === 0 || manifest.windows.includes('*')) {
    violations.push('Capability must explicitly name target windows and must not use wildcard "*".');
  }

  if (manifest.remote && Array.isArray(manifest.remote.urls) && manifest.remote.urls.length > 0) {
    violations.push('Remote URL capabilities are forbidden; Zuro Code webview must remain local-only.');
  }

  if (!Array.isArray(manifest.permissions) || manifest.permissions.length === 0) {
    violations.push('Permissions array must be explicitly declared.');
  } else {
    for (const perm of manifest.permissions) {
      if (FORBIDDEN_TAURI_PERMISSIONS.has(perm) || perm.endsWith(':allow-all') || perm.includes('*')) {
        violations.push(`Forbidden broad Tauri permission "${perm}" bypasses Zuro Code Permission Engine.`);
      }
    }
  }

  return { valid: violations.length === 0, violations };
}

export function auditCandidateWindowConfig(config: CandidateTauriConfig): PolicyAuditResult {
  const violations: string[] = [];
  const mainWin = config.app.windows.find((w) => w.label === 'main');

  if (!mainWin) {
    violations.push('Missing "main" window configuration.');
  } else if (mainWin.decorations !== true) {
    violations.push('Standard OS window frame (decorations: true) is required by owner decision Q6a.');
  }

  const csp = config.app.security?.csp;
  if (!csp || typeof csp !== 'string') {
    violations.push('Strict Content-Security-Policy (CSP) must be configured; null/disabled CSP is forbidden.');
  } else {
    if (csp.includes("'unsafe-eval'")) {
      violations.push("CSP must not enable 'unsafe-eval'.");
    }
    if (/https?:\/\/fonts\.(googleapis|gstatic)\.com/i.test(csp)) {
      violations.push('CSP must not load external web fonts (owner decision Q4b requires local system fonts).');
    }
    if (/connect-src[^;]*\*/i.test(csp)) {
      violations.push('CSP connect-src must not allow wildcard network access from the webview.');
    }
  }

  return { valid: violations.length === 0, violations };
}

export type UiLocale = 'en' | 'ar';
export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export interface DocumentDirectionAttributes {
  lang: UiLocale;
  dir: 'ltr' | 'rtl';
}

export function resolveDocumentDirection(locale: UiLocale): DocumentDirectionAttributes {
  return {
    lang: locale,
    dir: locale === 'ar' ? 'rtl' : 'ltr'
  };
}

export function resolveTheme(preference: ThemePreference, systemPrefersLight: boolean): ResolvedTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemPrefersLight ? 'light' : 'dark';
}

const PHYSICAL_CSS_PROPERTY_PATTERNS: ReadonlyArray<{ pattern: RegExp; hint: string }> = [
  { pattern: /\bmargin-(left|right)\s*:/i, hint: 'Use margin-inline-start / margin-inline-end for RTL/LTR.' },
  { pattern: /\bpadding-(left|right)\s*:/i, hint: 'Use padding-inline-start / padding-inline-end for RTL/LTR.' },
  { pattern: /\bborder-(left|right)(-[a-z]+)?\s*:/i, hint: 'Use border-inline-start / border-inline-end for RTL/LTR.' },
  { pattern: /(?:^|[;{\s])(left|right)\s*:/i, hint: 'Use inset-inline-start / inset-inline-end for RTL/LTR.' },
  { pattern: /\btext-align\s*:\s*(left|right)\b/i, hint: 'Use text-align: start / end rather than physical left/right.' }
];

export function auditBidiLogicalCss(cssSource: string): PolicyAuditResult {
  const violations: string[] = [];
  const lines = cssSource.split('\n');
  lines.forEach((line, idx) => {
    if (line.includes('/* bidi-physical-ok */')) return;
    for (const rule of PHYSICAL_CSS_PROPERTY_PATTERNS) {
      if (rule.pattern.test(line)) {
        violations.push(`Line ${idx + 1}: Physical directional CSS detected ("${line.trim()}"). ${rule.hint}`);
      }
    }
  });
  return { valid: violations.length === 0, violations };
}

export interface HostShellEnvironmentProbe {
  platform: NodeJS.Platform;
  isWindows: boolean;
  rustcVersion: string | null;
  cargoVersion: string | null;
  readyForWindowsTauriBuild: boolean;
  missingRequirements: string[];
}

function tryCommandVersion(cmd: string): string | null {
  try {
    return execFileSync(cmd, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000
    }).trim();
  } catch {
    return null;
  }
}

export function probeDesktopHostEnvironment(): HostShellEnvironmentProbe {
  const platform = process.platform;
  const isWindows = platform === 'win32';
  const rustcVersion = tryCommandVersion('rustc');
  const cargoVersion = tryCommandVersion('cargo');

  const missingRequirements: string[] = [];
  if (!isWindows) {
    missingRequirements.push(`Windows host OS required (current platform: "${platform}").`);
  }
  if (!rustcVersion) {
    missingRequirements.push('Rust compiler (rustc) is not installed.');
  }
  if (!cargoVersion) {
    missingRequirements.push('Cargo build tool (cargo) is not installed.');
  }
  if (!isWindows) {
    missingRequirements.push('Microsoft Edge WebView2 Windows runtime is unavailable on non-Windows host.');
  }

  return {
    platform,
    isWindows,
    rustcVersion,
    cargoVersion,
    readyForWindowsTauriBuild: missingRequirements.length === 0,
    missingRequirements
  };
}
