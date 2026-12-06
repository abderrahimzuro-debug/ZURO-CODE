import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { EphemeralMemoryVault, SecretRedactor } from '../exp03-secret-protection/secret-guard.ts';
import {
  evaluateSmartFallback,
  NormalizedProviderError,
  type ModelCompletionRequest,
  type PrivacyRuntimePolicy
} from '../exp05-provider-contracts/contracts.ts';
import { GeminiRestAdapter } from './gemini-adapter.ts';
import { GroqRestAdapter } from './groq-adapter.ts';

describe('EXP-06: Two Provider Adapters (Gemini & Groq Wire Protocol, Quota, Privacy & Fallback)', () => {
  const synthGeminiSecret = `AIzaSy${randomBytes(18).toString('base64url')}`;
  const synthGroqSecret = `gsk_${randomBytes(20).toString('hex')}`;

  let server: http.Server;
  let baseUrl = '';
  let nextScenario: 'ok' | 'gemini_401_echo_key' | 'gemini_429_quota_then_groq_ok' | 'groq_503' = 'ok';
  let requestCounter = 0;

  before(async () => {
    server = http.createServer((req, res) => {
      requestCounter += 1;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        const url = req.url ?? '';

        // Verify neither adapter leaks API keys into URL query parameters
        if (url.includes('key=') || url.includes(synthGeminiSecret) || url.includes(synthGroqSecret)) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Security violation: key sent in URL' } }));
          return;
        }

        if (url.includes(':generateContent')) {
          if (nextScenario === 'gemini_401_echo_key') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: { code: 401, message: `API key not valid: ${synthGeminiSecret}` }
              })
            );
            return;
          }

          if (nextScenario === 'gemini_429_quota_then_groq_ok') {
            res.writeHead(429, { 'Content-Type': 'application/json', 'retry-after': '3600' });
            res.end(
              JSON.stringify({
                error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Daily free quota exhausted for model.' }
              })
            );
            return;
          }

          const parsedReq = JSON.parse(rawBody) as {
            generationConfig?: { thinkingConfig?: { thinkingBudget?: number } };
          };
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              modelVersion: 'gemini-2.5-flash-001',
              candidates: [
                {
                  finishReason: 'STOP',
                  content: {
                    parts: [
                      {
                        text: `Gemini budget=${parsedReq.generationConfig?.thinkingConfig?.thinkingBudget ?? 'none'}`
                      }
                    ]
                  }
                }
              ],
              usageMetadata: {
                promptTokenCount: 120,
                candidatesTokenCount: 35,
                totalTokenCount: 185,
                cachedContentTokenCount: 80,
                thoughtsTokenCount: 30
              }
            })
          );
          return;
        }

        if (url.endsWith('/chat/completions')) {
          if (nextScenario === 'groq_503') {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'Service temporarily overloaded' } }));
            return;
          }

          const parsedGroq = JSON.parse(rawBody) as { reasoning_effort?: string };
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining-requests': '14399',
            'x-ratelimit-remaining-tokens': '295000'
          });
          res.end(
            JSON.stringify({
              model: 'qwen-qwq-32b',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: `Groq effort=${parsedGroq.reasoning_effort ?? 'none'}`
                  }
                }
              ],
              usage: {
                prompt_tokens: 95,
                completion_tokens: 28,
                total_tokens: 123,
                prompt_tokens_details: { cached_tokens: 40 },
                completion_tokens_details: { reasoning_tokens: 12 }
              }
            })
          );
          return;
        }

        res.writeHead(404);
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('parses Gemini & Groq completions, usage caching/reasoning tokens, and quota headers over HTTP', async () => {
    nextScenario = 'ok';
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);
    const geminiHandle = vault.storeSecret('gemini', 'default', synthGeminiSecret).handle;
    const groqHandle = vault.storeSecret('groq', 'default', synthGroqSecret).handle;

    const gemini = new GeminiRestAdapter({ baseUrl, vault, redactor });
    const groq = new GroqRestAdapter({ baseUrl, vault, redactor });

    const policy: PrivacyRuntimePolicy = {
      localOnlyMode: false,
      acknowledgedCloudProviders: new Set(['gemini', 'groq'])
    };

    const req: ModelCompletionRequest = {
      requestId: 'req-wire-1',
      modelId: 'test-model',
      messages: [
        { role: 'system', content: 'Follow blueprint.' },
        { role: 'user', content: 'Summarize module.' }
      ],
      reasoningLevel: 'extra_high',
      containsProjectCode: true
    };

    const geminiRes = await gemini.complete(req, geminiHandle, policy);
    assert.equal(geminiRes.text, 'Gemini budget=24576');
    assert.equal(geminiRes.reasoning.status, 'exact');
    assert.equal(geminiRes.usage.cachedInputTokens, 80);
    assert.equal(geminiRes.usage.reasoningTokens, 30);

    // Groq only supports ['fast', 'medium', 'high'] so 'extra_high' downgrades transparently to 'high'
    const groqRes = await groq.complete(req, groqHandle, policy);
    assert.equal(groqRes.text, 'Groq effort=high');
    assert.equal(groqRes.reasoning.status, 'downgraded');
    assert.equal(groqRes.reasoning.effectiveLevel, 'high');
    assert.equal(groqRes.quota.remainingRequests, 14399);
    assert.equal(groqRes.quota.remainingTokens, 295000);
    assert.equal(groqRes.usage.cachedInputTokens, 40);
  });

  it('redacts echoed API keys on HTTP 401 and prevents silent fallback on invalid credentials', async () => {
    nextScenario = 'gemini_401_echo_key';
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);
    const geminiHandle = vault.storeSecret('gemini', 'default', synthGeminiSecret).handle;
    const gemini = new GeminiRestAdapter({ baseUrl, vault, redactor });

    const req: ModelCompletionRequest = {
      requestId: 'req-401',
      modelId: 'gemini-2.5-flash',
      messages: [{ role: 'user', content: 'Ping' }],
      reasoningLevel: 'fast',
      containsProjectCode: false
    };

    let caught: NormalizedProviderError | null = null;
    try {
      await gemini.complete(req, geminiHandle, {
        localOnlyMode: false,
        acknowledgedCloudProviders: new Set()
      });
    } catch (err) {
      assert.ok(err instanceof NormalizedProviderError);
      caught = err;
    }

    assert.ok(caught !== null);
    assert.equal(caught.code, 'auth_invalid_key');
    assert.equal(caught.fallbackEligible, false);
    assert.equal(caught.message.includes(synthGeminiSecret), false);
    assert.ok(caught.message.includes('[REDACTED_SECRET]'));
  });

  it('executes Smart Fallback from Gemini (HTTP 429 quota exhausted) to Groq while preserving task summary', async () => {
    nextScenario = 'gemini_429_quota_then_groq_ok';
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);
    const geminiHandle = vault.storeSecret('gemini', 'default', synthGeminiSecret).handle;
    const groqHandle = vault.storeSecret('groq', 'default', synthGroqSecret).handle;

    const gemini = new GeminiRestAdapter({ baseUrl, vault, redactor });
    const groq = new GroqRestAdapter({ baseUrl, vault, redactor });

    const policy: PrivacyRuntimePolicy = {
      localOnlyMode: false,
      acknowledgedCloudProviders: new Set(['gemini', 'groq'])
    };

    const primaryReq: ModelCompletionRequest = {
      requestId: 'req-fallback-1',
      modelId: 'gemini-2.5-pro',
      messages: [{ role: 'user', content: 'Continue task step 2' }],
      reasoningLevel: 'high',
      containsProjectCode: true
    };

    let finalResponseText = '';
    try {
      await gemini.complete(primaryReq, geminiHandle, policy);
      assert.fail('Expected Gemini 429 quota error');
    } catch (err) {
      assert.ok(err instanceof NormalizedProviderError);
      assert.equal(err.code, 'quota_exhausted');
      const decision = evaluateSmartFallback(err, 1, true);
      assert.equal(decision.action, 'switch_provider');

      const handoffReq: ModelCompletionRequest = {
        ...primaryReq,
        modelId: 'qwen-qwq-32b',
        messages: [
          { role: 'system', content: 'Task handoff summary: Step 1 verified; complete Step 2.' },
          ...primaryReq.messages
        ]
      };
      const backupRes = await groq.complete(handoffReq, groqHandle, policy);
      finalResponseText = backupRes.text;
    }

    assert.equal(finalResponseText, 'Groq effort=high');
  });

  it('blocks unacknowledged cloud call before any network socket traffic is emitted', async () => {
    const beforeHits = requestCounter;
    const redactor = new SecretRedactor();
    const vault = new EphemeralMemoryVault(redactor);
    const geminiHandle = vault.storeSecret('gemini', 'default', synthGeminiSecret).handle;
    const gemini = new GeminiRestAdapter({ baseUrl, vault, redactor });

    await assert.rejects(
      () =>
        gemini.complete(
          {
            requestId: 'req-blocked-privacy',
            modelId: 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'const secretAlgo = 42;' }],
            reasoningLevel: 'fast',
            containsProjectCode: true
          },
          geminiHandle,
          {
            localOnlyMode: false,
            acknowledgedCloudProviders: new Set() // user has NOT consented yet
          }
        ),
      (err: unknown) => err instanceof NormalizedProviderError && err.code === 'privacy_gate_blocked'
    );

    assert.equal(requestCounter, beforeHits, 'Zero HTTP requests must be sent when privacy gate blocks egress.');
  });
});
