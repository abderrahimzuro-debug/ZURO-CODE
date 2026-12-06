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

export interface GroqAdapterOptions {
  baseUrl?: string;
  vault: SecretVaultPort;
  redactor: SecretRedactor;
  supportedReasoningLevels?: ReadonlyArray<ReasoningLevel>;
}

interface GroqRawResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id: string;
        function: { name: string; arguments: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
    completion_tokens_details?: {
      reasoning_tokens?: number;
    };
  };
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
}

function parseOptionalInt(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export class GroqRestAdapter implements ProviderAdapter {
  readonly providerId = 'groq';
  readonly displayName = 'Groq Cloud API';
  readonly locality = 'cloud' as const;
  readonly officialKeyPortalUrl = 'https://console.groq.com/keys';
  readonly officialDocsUrl = 'https://console.groq.com/docs/overview';

  private readonly baseUrl: string;
  private readonly vault: SecretVaultPort;
  private readonly redactor: SecretRedactor;
  private readonly supportedReasoningLevels: ReadonlyArray<ReasoningLevel>;

  constructor(options: GroqAdapterOptions) {
    this.baseUrl = (options.baseUrl ?? 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
    this.vault = options.vault;
    this.redactor = options.redactor;
    this.supportedReasoningLevels = options.supportedReasoningLevels ?? ['fast', 'medium', 'high'];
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
        message: 'No vault credential handle configured for Groq.',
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
    const effortMap: Record<string, 'low' | 'medium' | 'high'> = {
      fast: 'low',
      medium: 'medium',
      high: 'high'
    };

    const body: Record<string, unknown> = {
      model: request.modelId,
      messages: request.messages.map((m) => ({
        role: m.role,
        content: m.content
      }))
    };

    if (request.maxOutputTokens !== undefined) {
      body.max_completion_tokens = request.maxOutputTokens;
    }
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    if (reasoning.effectiveLevel && effortMap[reasoning.effectiveLevel]) {
      body.reasoning_effort = effortMap[reasoning.effectiveLevel];
    }

    const endpoint = `${this.baseUrl}/chat/completions`;
    const started = performance.now();

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(request.timeoutMs ?? 15_000)
      });
    } catch (err) {
      const safeMsg = this.redactor.redactText(err instanceof Error ? err.message : String(err));
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'network_unreachable',
        message: `Groq network request failed: ${safeMsg}`,
        retryableSameProvider: false,
        fallbackEligible: true
      });
    }

    const latencyMs = Math.round(performance.now() - started);
    const remainingReq = parseOptionalInt(res.headers.get('x-ratelimit-remaining-requests'));
    const remainingTok = parseOptionalInt(res.headers.get('x-ratelimit-remaining-tokens'));
    const retryAfterSec = parseOptionalInt(res.headers.get('retry-after'));
    const retryAfterMs = retryAfterSec !== null ? retryAfterSec * 1000 : null;

    const quota: ProviderQuotaSnapshot = {
      source:
        remainingReq !== null || remainingTok !== null || retryAfterMs !== null
          ? 'response_headers'
          : 'not_exposed_by_provider',
      remainingRequests: remainingReq,
      remainingTokens: remainingTok,
      retryAfterMs
    };

    const rawText = await res.text();
    let parsed: GroqRawResponse;
    try {
      parsed = JSON.parse(rawText) as GroqRawResponse;
    } catch {
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'malformed_provider_response',
        httpStatus: res.status,
        message: 'Groq returned non-JSON response payload.',
        retryableSameProvider: false,
        fallbackEligible: res.status >= 500,
        quota
      });
    }

    if (!res.ok) {
      throw this.classifyHttpError(res.status, parsed, quota);
    }

    const choice = parsed.choices?.[0];
    const toolCalls = (choice?.message?.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      toolName: tc.function.name,
      argumentsJson: tc.function.arguments
    }));

    const usage: TokenUsageMetrics = parsed.usage
      ? {
          usageSource: 'provider_reported',
          inputTokens: parsed.usage.prompt_tokens ?? null,
          outputTokens: parsed.usage.completion_tokens ?? null,
          totalTokens: parsed.usage.total_tokens ?? null,
          cachedInputTokens: parsed.usage.prompt_tokens_details?.cached_tokens ?? null,
          reasoningTokens: parsed.usage.completion_tokens_details?.reasoning_tokens ?? null
        }
      : unavailableUsageMetrics();

    const finishMap: Record<string, ModelCompletionResponse['finishReason']> = {
      stop: 'stop',
      length: 'length',
      tool_calls: 'tool_calls',
      content_filter: 'content_filter'
    };

    return {
      requestId: request.requestId,
      providerId: this.providerId,
      modelVersion: parsed.model ?? request.modelId,
      text: choice?.message?.content ?? '',
      toolCalls,
      finishReason: finishMap[choice?.finish_reason ?? ''] ?? 'unknown',
      latencyMs,
      reasoning,
      usage,
      quota
    };
  }

  private classifyHttpError(
    status: number,
    payload: GroqRawResponse,
    quota: ProviderQuotaSnapshot
  ): NormalizedProviderError {
    const safeMessage = this.redactor.redactText(payload.error?.message ?? `HTTP ${status}`);

    if (status === 401) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'auth_invalid_key',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: false,
        fallbackEligible: false,
        quota
      });
    }

    if (status === 403) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'permission_or_region_denied',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: false,
        fallbackEligible: false,
        quota
      });
    }

    if (status === 413 || (status === 400 && /context_length|too large|reduce the length/i.test(safeMessage))) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'context_length_exceeded',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: false,
        fallbackEligible: false,
        quota
      });
    }

    if (status === 429) {
      const isDailyQuota = /tokens per day|requests per day|quota/i.test(safeMessage);
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: isDailyQuota ? 'quota_exhausted' : 'rate_limit_transient',
        httpStatus: status,
        message: safeMessage,
        retryableSameProvider: !isDailyQuota,
        fallbackEligible: true,
        quota
      });
    }

    return new NormalizedProviderError({
      providerId: this.providerId,
      code: 'provider_overloaded_or_5xx',
      httpStatus: status,
      message: safeMessage,
      retryableSameProvider: status >= 500,
      fallbackEligible: status >= 500,
      quota
    });
  }
}
