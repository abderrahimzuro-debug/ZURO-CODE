import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  enforcePrivacyEgressGate,
  evaluateSmartFallback,
  NormalizedProviderError,
  resolveReasoningCapability,
  unavailableUsageMetrics,
  type ModelCompletionRequest
} from './contracts.ts';

describe('EXP-05: Provider-Neutral Contracts, Reasoning Translation, Privacy Gate & Smart Fallback', () => {
  it('maps unified reasoning levels accurately and reports honest downgrades or unsupported models', () => {
    const exact = resolveReasoningCapability('high', ['fast', 'medium', 'high']);
    assert.equal(exact.status, 'exact');
    assert.equal(exact.effectiveLevel, 'high');
    assert.equal(exact.notice, null);

    const downgraded = resolveReasoningCapability('extra_high', ['fast', 'medium', 'high']);
    assert.equal(downgraded.status, 'downgraded');
    assert.equal(downgraded.effectiveLevel, 'high');
    assert.ok(downgraded.notice?.includes('downgraded to "high"'));

    const noneSupported = resolveReasoningCapability('medium', []);
    assert.equal(noneSupported.status, 'unsupported_ignored');
    assert.equal(noneSupported.effectiveLevel, null);
  });

  it('never fabricates token metrics when a provider omits usage metadata', () => {
    const usage = unavailableUsageMetrics();
    assert.equal(usage.usageSource, 'unavailable');
    assert.equal(usage.inputTokens, null);
    assert.equal(usage.outputTokens, null);
    assert.equal(usage.totalTokens, null);
  });

  it('blocks cloud egress when Local-Only Mode is active or provider privacy terms are unacknowledged', () => {
    const reqWithCode: ModelCompletionRequest = {
      requestId: 'req-1',
      modelId: 'gemini-2.5-flash',
      messages: [{ role: 'user', content: 'Explain main.ts' }],
      reasoningLevel: 'auto',
      containsProjectCode: true
    };

    // 1. Local-Only Mode blocks cloud even if privacy terms were previously acknowledged
    assert.throws(
      () =>
        enforcePrivacyEgressGate('gemini', 'cloud', reqWithCode, {
          localOnlyMode: true,
          acknowledgedCloudProviders: new Set(['gemini'])
        }),
      (err: unknown) => err instanceof NormalizedProviderError && err.code === 'privacy_gate_blocked'
    );

    // 2. Local Ollama is permitted in Local-Only Mode
    assert.doesNotThrow(() =>
      enforcePrivacyEgressGate('ollama', 'local', reqWithCode, {
        localOnlyMode: true,
        acknowledgedCloudProviders: new Set()
      })
    );

    // 3. Unacknowledged cloud provider blocked when sending project code
    assert.throws(
      () =>
        enforcePrivacyEgressGate('groq', 'cloud', reqWithCode, {
          localOnlyMode: false,
          acknowledgedCloudProviders: new Set(['gemini'])
        }),
      (err: unknown) =>
        err instanceof NormalizedProviderError &&
        err.code === 'privacy_gate_blocked' &&
        err.fallbackEligible === false
    );
  });

  it('distinguishes HTTP 401 broken keys, transient 429 rate limits, quota exhaustion, and context overflow', () => {
    const authErr = new NormalizedProviderError({
      providerId: 'gemini',
      code: 'auth_invalid_key',
      httpStatus: 401,
      message: 'API key invalid',
      retryableSameProvider: false,
      fallbackEligible: false
    });
    const authDecision = evaluateSmartFallback(authErr, 1, true);
    assert.equal(authDecision.action, 'halt_and_prompt_user');

    const transient429 = new NormalizedProviderError({
      providerId: 'groq',
      code: 'rate_limit_transient',
      httpStatus: 429,
      message: 'Too many requests per minute',
      retryableSameProvider: true,
      fallbackEligible: true,
      quota: {
        source: 'response_headers',
        remainingRequests: 0,
        remainingTokens: 12000,
        retryAfterMs: 1500
      }
    });
    const first429Decision = evaluateSmartFallback(transient429, 1, true);
    assert.deepEqual(first429Decision, {
      action: 'retry_same_provider',
      delayMs: 1500,
      reason: 'Transient HTTP 429 rate limit; honouring retry-after (1500ms) before switching models.'
    });

    // Second consecutive 429 switches provider
    const second429Decision = evaluateSmartFallback(transient429, 2, true);
    assert.equal(second429Decision.action, 'switch_provider');

    const quotaZero = new NormalizedProviderError({
      providerId: 'gemini',
      code: 'quota_exhausted',
      httpStatus: 429,
      message: 'Daily free quota exhausted',
      retryableSameProvider: false,
      fallbackEligible: true
    });
    assert.equal(evaluateSmartFallback(quotaZero, 1, true).action, 'switch_provider');
    assert.equal(evaluateSmartFallback(quotaZero, 1, false).action, 'halt_and_prompt_user');

    const ctxOverflow = new NormalizedProviderError({
      providerId: 'groq',
      code: 'context_length_exceeded',
      httpStatus: 413,
      message: 'Request too large',
      retryableSameProvider: false,
      fallbackEligible: false
    });
    assert.equal(evaluateSmartFallback(ctxOverflow, 1, true).action, 'compact_context_and_retry');
  });
});
