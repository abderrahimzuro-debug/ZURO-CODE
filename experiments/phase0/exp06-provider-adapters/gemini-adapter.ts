import { performance } from 'node:perf_hooks';
import type { SecretRedactor, SecretVaultPort, VaultHandle } from '../exp03-secret-protection/secret-guard.ts';
import {
  enforcePrivacyEgressGate,
  NormalizedProviderError,
  resolveReasoningCapability,
  unavailableUsageMetrics,
  type ModelCompletionRequest,
  type ModelCompletionResponse,
  type PrivacyRuntimePolicy,
  type ProviderAdapter,
  type ProviderQuotaSnapshot,
  type ReasoningLevel,
  type TokenUsageMetrics
} from '../exp05-provider-contracts/contracts.ts';

export interface GeminiAdapterOptions {
  baseUrl?: string;
  vault: SecretVaultPort;
  redactor: SecretRedactor;
  supportedReasoningLevels?: ReadonlyArray<ReasoningLevel>;
}

const GEMINI_BUDGET_BY_LEVEL: Record<ReasoningLevel, number | null> = {
  auto: -1,
  fast: 0,
  medium: 2048,
  high: 8192,
  extra_high: 24576
};

interface GeminiRawResponse {
  modelVersion?: string;
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{
        text?: string;
        functionCall?: { name: string; args?: Record<string, unknown> };
      }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
    cachedContentTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  error?: {
    code?: number;
    status?: string;
    message?: string;
  };
}

export class GeminiRestAdapter implements ProviderAdapter {
  readonly providerId = 'gemini';
  readonly displayName = 'Google Gemini API';
  readonly locality = 'cloud' as const;
  readonly officialKeyPortalUrl = 'https://aistudio.google.com/apikey';
  readonly officialDocsUrl = 'https://ai.google.dev/gemini-api/docs';

  private readonly baseUrl: string;
  private readonly vault: SecretVaultPort;
  private readonly redactor: SecretRedactor;
  private readonly supportedReasoningLevels: ReadonlyArray<ReasoningLevel>;

  constructor(options: GeminiAdapterOptions) {
    this.baseUrl = (options.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    this.vault = options.vault;
    this.redactor = options.redactor;
    this.supportedReasoningLevels = options.supportedReasoningLevels ?? [
      'auto',
      'fast',
      'medium',
      'high',
      'extra_high'
    ];
  }

  async complete(
    request: ModelCompletionRequest,
    credentialHandle: VaultHandle | null,
    privacyPolicy: PrivacyRuntimePolicy
  ): Promise<ModelCompletionResponse> {
    enforcePrivacyEgressGate(this.providerId, this.locality, request, privacyPolicy);

    if (!credentialHandle) {
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'auth_missing_key',
        message: 'No vault credential handle configured for Gemini.',
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    const apiKey = this.vault.resolveSecretForAdapterOnly(credentialHandle);
    if (!apiKey) {
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'auth_missing_key',
        message: `Credential handle "${credentialHandle}" not found in vault.`,
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    const reasoning = resolveReasoningCapability(request.reasoningLevel, this.supportedReasoningLevels);
    const systemMsgs = request.messages.filter((m) => m.role === 'system').map((m) => m.content);
    const chatContents = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));

    const generationConfig: Record<string, unknown> = {};
    if (request.maxOutputTokens !== undefined) {
      generationConfig.maxOutputTokens = request.maxOutputTokens;
    }
    if (request.temperature !== undefined) {
      generationConfig.temperature = request.temperature;
    }
    if (reasoning.effectiveLevel !== null) {
      const budget = GEMINI_BUDGET_BY_LEVEL[reasoning.effectiveLevel];
      if (budget !== null) {
        generationConfig.thinkingConfig = { thinkingBudget: budget };
      }
    }

    const body: Record<string, unknown> = {
      contents: chatContents,
      generationConfig
    };
    if (systemMsgs.length > 0) {
      body.systemInstruction = { parts: [{ text: systemMsgs.join('\n\n') }] };
    }

    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(request.modelId)}:generateContent`;
    const started = performance.now();

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(request.timeoutMs ?? 15_000)
      });
    } catch (err) {
      const safeMsg = this.redactor.redactText(err instanceof Error ? err.message : String(err));
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'network_unreachable',
        message: `Gemini network request failed: ${safeMsg}`,
        retryableSameProvider: false,
        fallbackEligible: true
      });
    }

    const latencyMs = Math.round(performance.now() - started);
    const retryAfterHeader = res.headers.get('retry-after');
    const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : null;
    const rawText = await res.text();

    let parsed: GeminiRawResponse;
    try {
      parsed = JSON.parse(rawText) as GeminiRawResponse;
    } catch {
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'malformed_provider_response',
        httpStatus: res.status,
        message: 'Gemini returned non-JSON response payload.',
        retryableSameProvider: false,
        fallbackEligible: res.status >= 500
      });
    }

    if (!res.ok) {
      throw this.classifyHttpError(res.status, parsed, retryAfterMs);
    }

    const candidate = parsed.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const textOut = parts
      .map((p) => p.text ?? '')
      .filter((t) => t.length > 0)
      .join('');

    const toolCalls = parts
      .filter((p) => p.functionCall !== undefined)
      .map((p, idx) => ({
        id: `${request.requestId}-call-${idx + 1}`,
        toolName: p.functionCall!.name,
        argumentsJson: JSON.stringify(p.functionCall!.args ?? {})
      }));

    const usage: TokenUsageMetrics = parsed.usageMetadata
      ? {
          usageSource: 'provider_reported',
          inputTokens: parsed.usageMetadata.promptTokenCount ?? null,
          outputTokens: parsed.usageMetadata.candidatesTokenCount ?? null,
          totalTokens: parsed.usageMetadata.totalTokenCount ?? null,
          cachedInputTokens: parsed.usageMetadata.cachedContentTokenCount ?? null,
          reasoningTokens: parsed.usageMetadata.thoughtsTokenCount ?? null
        }
      : unavailableUsageMetrics();

    const quota: ProviderQuotaSnapshot = {
      source: retryAfterMs !== null ? 'response_headers' : 'not_exposed_by_provider',
      remainingRequests: null,
      remainingTokens: null,
      retryAfterMs
    };

    const finishMap: Record<string, ModelCompletionResponse['finishReason']> = {
      STOP: 'stop',
      MAX_TOKENS: 'length',
      SAFETY: 'content_filter'
    };

    return {
      requestId: request.requestId,
      providerId: this.providerId,
      modelVersion: parsed.modelVersion ?? request.modelId,
      text: textOut,
      toolCalls,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : (finishMap[candidate?.finishReason ?? ''] ?? 'unknown'),
      latencyMs,
      reasoning,
      usage,
      quota
    };
  }

  private classifyHttpError(
    status: number,
    payload: GeminiRawResponse,
    retryAfterMs: number | null
  ): NormalizedProviderError {
    const safeMessage = this.redactor.redactText(payload.error?.message ?? `HTTP ${status}`);

    if (status === 401 || (status === 400 && /api key not valid/i.test(safeMessage))) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'auth_invalid_key',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    if (status === 403) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'permission_or_region_denied',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    if (status === 404) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'model_not_found',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    if (status === 429) {
      const isDailyQuota = /quota|daily|billing/i.test(safeMessage);
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: isDailyQuota ? 'quota_exhausted' : 'rate_limit_transient',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: !isDailyQuota,
        fallbackEligible: true,
        quota: {
          source: retryAfterMs !== null ? 'response_headers' : 'error_payload',
          remainingRequests: 0,
          remainingTokens: isDailyQuota ? 0 : null,
          retryAfterMs
        }
      });
    }

    if (status === 400 && /token|context|too large/i.test(safeMessage)) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'context_length_exceeded',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    return new NormalizedProviderError({
      providerId: this.providerId,
      code: 'provider_overloaded_or_5xx',
      httpStatus: status,
      message: safeMessage,
      retryableSameProvider: status >= 500,
      fallbackEligible: status >= 500
    });
  }
}
