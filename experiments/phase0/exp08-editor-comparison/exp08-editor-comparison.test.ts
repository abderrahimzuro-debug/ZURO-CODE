import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CODEMIRROR6_VERIFIED_FOOTPRINT,
  evaluateWindowsEditorComparison,
  generateDeterministicEditorCorpus,
  MONACO_VERIFIED_FOOTPRINT,
  type WindowsEditorBenchmarkRun
} from './editor-comparison-spec.ts';

describe('EXP-08: Monaco vs CodeMirror 6 Footprint Audit, Workload Corpus & Windows Gate', () => {
  it('records verified npm package footprints and enforces sum consistency', () => {
    const cmSum = CODEMIRROR6_VERIFIED_FOOTPRINT.packageSet.reduce((acc, p) => acc + p.unpackedBytes, 0);
    assert.equal(cmSum, CODEMIRROR6_VERIFIED_FOOTPRINT.totalUnpackedBytes);
    assert.ok(MONACO_VERIFIED_FOOTPRINT.totalUnpackedBytes > CODEMIRROR6_VERIFIED_FOOTPRINT.totalUnpackedBytes);
  });

  it('generates deterministic mixed TypeScript + Arabic RTL benchmark workloads at 1k and 10k lines', () => {
    const corpus1k = generateDeterministicEditorCorpus(1000);
    const lines = corpus1k.split('\n');
    assert.equal(lines.length, 1000);
    assert.ok(lines[4]?.includes('التحقق من اتجاه النص العربي'));
    assert.ok(lines[0]?.startsWith('export const metricValue_1'));
  });

  it('refuses to mark editor comparison complete when measurements do not come from Windows WebView2', () => {
    assert.equal(evaluateWindowsEditorComparison(null, null).status, 'pending_windows_webview2');

    const linuxRun: WindowsEditorBenchmarkRun = {
      candidate: 'codemirror6',
      hostPlatform: 'linux',
      webviewRuntime: 'HeadlessChromium',
      coldMountMs: 40,
      load10kLinesMs: 25,
      load50kLinesMs: 90,
      typingEditP95Ms: 4,
      scrollFrameP95Ms: 8,
      fiveTabWorkingSetDeltaMb: 28,
      rtlBidiCommentIntegrityPassed: true,
      diffViewPassed: true,
      keyboardScreenReaderNavigationPassed: true
    };

    const verdict = evaluateWindowsEditorComparison({ ...linuxRun, candidate: 'monaco' }, linuxRun);
    assert.equal(verdict.status, 'pending_windows_webview2');
  });

  it('evaluates genuine Windows WebView2 runs neutrally against startup, latency, and RAM budgets', () => {
    const monacoWin: WindowsEditorBenchmarkRun = {
      candidate: 'monaco',
      hostPlatform: 'win32',
      webviewRuntime: 'WebView2 Edg/131.0',
      coldMountMs: 310, // exceeds 250ms budget
      load10kLinesMs: 95,
      load50kLinesMs: 280,
      typingEditP95Ms: 9,
      scrollFrameP95Ms: 14,
      fiveTabWorkingSetDeltaMb: 145, // exceeds 120MB budget
      rtlBidiCommentIntegrityPassed: true,
      diffViewPassed: true,
      keyboardScreenReaderNavigationPassed: true
    };

    const cmWin: WindowsEditorBenchmarkRun = {
      candidate: 'codemirror6',
      hostPlatform: 'win32',
      webviewRuntime: 'WebView2 Edg/131.0',
      coldMountMs: 55,
      load10kLinesMs: 32,
      load50kLinesMs: 115,
      typingEditP95Ms: 4.5,
      scrollFrameP95Ms: 10.2,
      fiveTabWorkingSetDeltaMb: 34,
      rtlBidiCommentIntegrityPassed: true,
      diffViewPassed: true,
      keyboardScreenReaderNavigationPassed: true
    };

    const verdict = evaluateWindowsEditorComparison(monacoWin, cmWin);
    assert.equal(verdict.status, 'evaluated');
    if (verdict.status === 'evaluated') {
      assert.equal(verdict.monacoPassedAllBudgets, false);
      assert.equal(verdict.monacoFailures.length, 2);
      assert.equal(verdict.codemirrorPassedAllBudgets, true);
      assert.equal(verdict.codemirrorFailures.length, 0);
    }
  });
});
