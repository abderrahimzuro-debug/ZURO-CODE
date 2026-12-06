export interface VerifiedNpmFootprint {
  packageSet: ReadonlyArray<{ name: string; version: string; license: string; unpackedBytes: number }>;
  totalUnpackedBytes: number;
  verifiedDateIso: string;
}

export const MONACO_VERIFIED_FOOTPRINT: VerifiedNpmFootprint = {
  packageSet: [
    {
      name: 'monaco-editor',
      version: '0.58.0',
      license: 'MIT',
      unpackedBytes: 80_070_496
    }
  ],
  totalUnpackedBytes: 80_070_496,
  verifiedDateIso: '2026-12-06'
};

export const CODEMIRROR6_VERIFIED_FOOTPRINT: VerifiedNpmFootprint = {
  packageSet: [
    { name: '@codemirror/state', version: '6.7.6', license: 'MIT', unpackedBytes: 440_367 },
    { name: '@codemirror/view', version: '6.44.2', license: 'MIT', unpackedBytes: 1_280_040 },
    { name: '@codemirror/language', version: '6.13.1', license: 'MIT', unpackedBytes: 291_304 },
    { name: '@codemirror/merge', version: '6.13.0', license: 'MIT', unpackedBytes: 188_234 },
    { name: '@codemirror/lang-javascript', version: '6.2.5', license: 'MIT', unpackedBytes: 64_094 }
  ],
  totalUnpackedBytes: 2_264_039,
  verifiedDateIso: '2026-12-06'
};

export interface WindowsEditorBenchmarkRun {
  candidate: 'monaco' | 'codemirror6';
  hostPlatform: string;
  webviewRuntime: string;
  coldMountMs: number;
  load10kLinesMs: number;
  load50kLinesMs: number;
  typingEditP95Ms: number;
  scrollFrameP95Ms: number;
  fiveTabWorkingSetDeltaMb: number;
  rtlBidiCommentIntegrityPassed: boolean;
  diffViewPassed: boolean;
  keyboardScreenReaderNavigationPassed: boolean;
}

export interface EditorBenchmarkBudgets {
  maxColdMountMs: number;
  maxLoad10kLinesMs: number;
  maxLoad50kLinesMs: number;
  maxTypingEditP95Ms: number;
  maxScrollFrameP95Ms: number;
  maxFiveTabWorkingSetDeltaMb: number;
}

export const DEFAULT_WINDOWS_EDITOR_BUDGETS: EditorBenchmarkBudgets = {
  maxColdMountMs: 250,
  maxLoad10kLinesMs: 120,
  maxLoad50kLinesMs: 400,
  maxTypingEditP95Ms: 16,
  maxScrollFrameP95Ms: 16.7,
  maxFiveTabWorkingSetDeltaMb: 120
};

export type EditorComparisonVerdict =
  | {
      status: 'pending_windows_webview2';
      reason: string;
    }
  | {
      status: 'evaluated';
      monacoPassedAllBudgets: boolean;
      codemirrorPassedAllBudgets: boolean;
      monacoFailures: string[];
      codemirrorFailures: string[];
    };

function checkRunAgainstBudgets(run: WindowsEditorBenchmarkRun, budgets: EditorBenchmarkBudgets): string[] {
  const failures: string[] = [];
  if (run.coldMountMs > budgets.maxColdMountMs) {
    failures.push(`coldMountMs ${run.coldMountMs}ms > ${budgets.maxColdMountMs}ms`);
  }
  if (run.load10kLinesMs > budgets.maxLoad10kLinesMs) {
    failures.push(`load10kLinesMs ${run.load10kLinesMs}ms > ${budgets.maxLoad10kLinesMs}ms`);
  }
  if (run.load50kLinesMs > budgets.maxLoad50kLinesMs) {
    failures.push(`load50kLinesMs ${run.load50kLinesMs}ms > ${budgets.maxLoad50kLinesMs}ms`);
  }
  if (run.typingEditP95Ms > budgets.maxTypingEditP95Ms) {
    failures.push(`typingEditP95Ms ${run.typingEditP95Ms}ms > ${budgets.maxTypingEditP95Ms}ms`);
  }
  if (run.scrollFrameP95Ms > budgets.maxScrollFrameP95Ms) {
    failures.push(`scrollFrameP95Ms ${run.scrollFrameP95Ms}ms > ${budgets.maxScrollFrameP95Ms}ms`);
  }
  if (run.fiveTabWorkingSetDeltaMb > budgets.maxFiveTabWorkingSetDeltaMb) {
    failures.push(
      `fiveTabWorkingSetDeltaMb ${run.fiveTabWorkingSetDeltaMb}MB > ${budgets.maxFiveTabWorkingSetDeltaMb}MB`
    );
  }
  if (!run.rtlBidiCommentIntegrityPassed) {
    failures.push('Arabic RTL inline comment cursor/selection integrity check failed.');
  }
  if (!run.diffViewPassed) {
    failures.push('Unified/side-by-side diff review check failed.');
  }
  if (!run.keyboardScreenReaderNavigationPassed) {
    failures.push('Keyboard focus trap / accessibility check failed.');
  }
  return failures;
}

export function evaluateWindowsEditorComparison(
  monacoRun: WindowsEditorBenchmarkRun | null,
  codemirrorRun: WindowsEditorBenchmarkRun | null,
  budgets: EditorBenchmarkBudgets = DEFAULT_WINDOWS_EDITOR_BUDGETS
): EditorComparisonVerdict {
  if (!monacoRun || !codemirrorRun) {
    return {
      status: 'pending_windows_webview2',
      reason: 'Both Monaco and CodeMirror 6 runs must be collected on Windows WebView2 before selecting an editor.'
    };
  }

  for (const run of [monacoRun, codemirrorRun]) {
    if (run.hostPlatform !== 'win32' || !/webview2|edg\//i.test(run.webviewRuntime)) {
      return {
        status: 'pending_windows_webview2',
        reason: `Candidate "${run.candidate}" was recorded on "${run.hostPlatform}" (${run.webviewRuntime}); native Windows WebView2 evidence is required.`
      };
    }
  }

  const monacoFailures = checkRunAgainstBudgets(monacoRun, budgets);
  const codemirrorFailures = checkRunAgainstBudgets(codemirrorRun, budgets);

  return {
    status: 'evaluated',
    monacoPassedAllBudgets: monacoFailures.length === 0,
    codemirrorPassedAllBudgets: codemirrorFailures.length === 0,
    monacoFailures,
    codemirrorFailures
  };
}

/**
 * Generates the deterministic mixed TypeScript + Arabic RTL inline comment workload
 * used to benchmark 1k, 10k, and 50k line files identically in Monaco and CodeMirror 6.
 */
export function generateDeterministicEditorCorpus(lineCount: number): string {
  if (lineCount < 1 || !Number.isInteger(lineCount)) {
    throw new Error('lineCount must be a positive integer.');
  }
  const lines: string[] = [];
  for (let i = 1; i <= lineCount; i++) {
    if (i % 5 === 0) {
      lines.push(`// السطر ${i}: التحقق من اتجاه النص العربي (RTL) داخل محرر الأكواد`);
    } else {
      lines.push(`export const metricValue_${i}: number = ${i} * 2;`);
    }
  }
  return lines.join('\n');
}
