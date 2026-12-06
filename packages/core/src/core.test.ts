import { describe, expect, it } from 'vitest';
import {
  computeUnifiedDiff,
  enforcePrivacyEgressGate,
  NormalizedProviderError,
  resolveReasoningCapability
} from './index.ts';

describe('@zuro-code/core portable contracts', () => {
  it('computes deterministic unified diffs for create, modify, and delete operations', () => {
    const created = computeUnifiedDiff('src/hello.ts', '', 'export const x = 1;\n', 'create');
    expect(created.operation).toBe('create');
    expect(created.additions).toBe(1);
    expect(created.deletions).toBe(0);
    expect(created.unifiedPatch).toContain('--- /dev/null');
    expect(created.unifiedPatch).toContain('+++ b/src/hello.ts');

    const modified = computeUnifiedDiff(
      'src/hello.ts',
      'export const x = 1;\nexport const y = 2;\n',
      'export const x = 10;\nexport const y = 2;\n',
      'modify'
    );
    expect(modified.additions).toBe(1);
    expect(modified.deletions).toBe(1);
    expect(modified.lines.some((l) => l.kind === 'remove' && l.content === 'export const x = 1;')).toBe(
      true
    );
    expect(modified.lines.some((l) => l.kind === 'add' && l.content === 'export const x = 10;')).toBe(
      true
    );

    const deleted = computeUnifiedDiff('src/hello.ts', 'export const x = 10;\n', '', 'delete');
    expect(deleted.additions).toBe(0);
    expect(deleted.deletions).toBe(1);
    expect(deleted.unifiedPatch).toContain('+++ /dev/null');
  });

  it('resolves reasoning levels honestly without fabricating unsupported capabilities', () => {
    const exact = resolveReasoningCapability('high', ['fast', 'medium', 'high']);
    expect(exact.status).toBe('exact');
    expect(exact.effectiveLevel).toBe('high');

    const downgraded = resolveReasoningCapability('extra_high', ['fast', 'medium', 'high']);
    expect(downgraded.status).toBe('downgraded');
    expect(downgraded.effectiveLevel).toBe('high');

    const unsupported = resolveReasoningCapability('high', []);
    expect(unsupported.status).toBe('unsupported_ignored');
    expect(unsupported.effectiveLevel).toBeNull();
  });

  it('enforces Local-Only Mode and per-provider privacy consent before cloud code egress', () => {
    expect(() =>
      enforcePrivacyEgressGate(
        'gemini',
        'cloud',
        {
          requestId: 'r1',
          modelId: 'gemini-2.5-flash',
          messages: [{ role: 'user', content: 'hi' }],
          reasoningLevel: 'auto',
          containsProjectCode: false
        },
        {
          localOnlyMode: true,
          acknowledgedCloudProviders: new Set(['gemini'])
        }
      )
    ).toThrow(NormalizedProviderError);

    expect(() =>
      enforcePrivacyEgressGate(
        'groq',
        'cloud',
        {
          requestId: 'r2',
          modelId: 'llama-3.3-70b-versatile',
          messages: [{ role: 'user', content: 'inspect src/app.ts' }],
          reasoningLevel: 'auto',
          containsProjectCode: true
        },
        {
          localOnlyMode: false,
          acknowledgedCloudProviders: new Set()
        }
      )
    ).toThrow(/privacy notice/i);
  });
});
