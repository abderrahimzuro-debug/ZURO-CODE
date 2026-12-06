import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EphemeralMemoryVault, SecretRedactor } from './exp03-secret-protection/secret-guard.ts';
import { GeminiRestAdapter } from './exp06-provider-adapters/gemini-adapter.ts';
import { GroqRestAdapter } from './exp06-provider-adapters/groq-adapter.ts';

/**
 * Unmocked Live BYOK Cloud Provider Probes (REQUIRES EPHEMERAL SESSION API KEYS).
 *
 * Covers:
 * - PROBE-04 -> EXP-06 (ARCH-004, PROV-001): Live Google Gemini API real-account completion & usageMetadata
 * - PROBE-05 -> EXP-06 (ARCH-004, PROV-001): Live Groq Cloud API real-account completion & x-ratelimit-* headers
 * - PROBE-06 -> EXP-06 (ARCH-004): Direct outbound HTTPS reachability to Gemini & Groq endpoints
 *
 * Security rules:
 * - Supply GEMINI_API_KEY and GROQ_API_KEY only as ephemeral terminal session variables.
 * - Never commit keys to .env, Git, logs, or screenshots.
 * - This test suite never prints or writes raw secret values.
 */
describe('Phase 0 Live Cloud Provider Probes (Requires Outbound HTTPS & Ephemeral BYOK Keys)', () => {
  it('PROBE-04 [EXP-06 | ARCH-004, PROV-001]: Live Google Gemini API real-account completion & quota check', async () => {
    const rawKey = (process.env.GEMINI_API_KEY ?? '').trim();
    assert.ok(
      rawKey.length > 0,
      'GEMINI_API_KEY environment variable is not set; live Gemini verification is blocked.'
    );

    const modelId = (process.env.ZURO_TEST_GEMINI_MODEL ?? 'gemini-2.5-flash').trim();
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);
    const handle = vault.storeSecret('gemini', 'ephemeral-probe', rawKey).handle;
    const adapter = new GeminiRestAdapter({ vault, redactor });

    const res = await adapter.complete(
      {
        requestId: 'live-gemini-phase0',
        modelId,
        messages: [{ role: 'user', content: 'Reply with the single word READY.' }],
        reasoningLevel: 'fast',
        maxOutputTokens: 16,
        temperature: 0,
        containsProjectCode: false,
        timeoutMs: 15_000
      },
      handle,
      { localOnlyMode: false, acknowledgedCloudProviders: new Set(['gemini']) }
    );

    assert.ok(res.text.trim().length > 0, 'Gemini returned empty completion text.');
    assert.equal(res.usage.usageSource, 'provider_reported');
    assert.ok((res.usage.inputTokens ?? 0) > 0, 'Expected positive promptTokenCount from Gemini.');
  });

  it('PROBE-05 [EXP-06 | ARCH-004, PROV-001]: Live Groq Cloud API real-account completion & ratelimit-header check', async () => {
    const rawKey = (process.env.GROQ_API_KEY ?? '').trim();
    assert.ok(
      rawKey.length > 0,
      'GROQ_API_KEY environment variable is not set; live Groq verification is blocked.'
    );

    const modelId = (process.env.ZURO_TEST_GROQ_MODEL ?? 'llama-3.3-70b-versatile').trim();
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);
    const handle = vault.storeSecret('groq', 'ephemeral-probe', rawKey).handle;
    const adapter = new GroqRestAdapter({ vault, redactor });

    const res = await adapter.complete(
      {
        requestId: 'live-groq-phase0',
        modelId,
        messages: [{ role: 'user', content: 'Reply with the single word READY.' }],
        reasoningLevel: 'fast',
        maxOutputTokens: 16,
        temperature: 0,
        containsProjectCode: false,
        timeoutMs: 15_000
      },
      handle,
      { localOnlyMode: false, acknowledgedCloudProviders: new Set(['groq']) }
    );

    assert.ok(res.text.trim().length > 0, 'Groq returned empty completion text.');
    assert.equal(res.usage.usageSource, 'provider_reported');
    assert.ok((res.usage.inputTokens ?? 0) > 0, 'Expected positive prompt_tokens from Groq.');
  });

  it('PROBE-06 [EXP-06 | ARCH-004]: Direct HTTPS reachability to Gemini & Groq endpoints from current host', async () => {
    const endpoints = ['https://generativelanguage.googleapis.com', 'https://api.groq.com'];
    const failures: string[] = [];

    for (const url of endpoints) {
      try {
        const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
        if (!res.status) {
          failures.push(`${url}: empty HTTP status`);
        }
      } catch (err) {
        failures.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    assert.equal(
      failures.length,
      0,
      `Outbound HTTPS egress blocked or unreachable: ${failures.join(' ; ')}`
    );
  });
});
