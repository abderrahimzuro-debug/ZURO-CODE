import { performance } from 'node:perf_hooks';
import {
  PROVIDER_CATALOG,
  enforcePrivacyEgressGate,
  NormalizedProviderError,
  resolveReasoningCapability,
  unavailableUsageMetrics,
  type ModelCompletionRequest,
  type ModelCompletionResponse,
  type PrivacyRuntimePolicy,
  type ProviderId,
  type ProviderQuotaSnapshot,
  type ReasoningLevel,
  type TokenUsageMetrics,
  type ToolCallInvocation
} from '@zuro-code/core';
import type { EphemeralProcessMemoryVault, SecretRedactor } from '../security/secret-vault.ts';

export interface ProviderRuntimeAdapter {
  readonly providerId: ProviderId;
  readonly displayName: string;
  complete(
    request: ModelCompletionRequest,
    privacyPolicy: PrivacyRuntimePolicy,
    signal?: AbortSignal
  ): Promise<ModelCompletionResponse>;
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) {
    return timeoutSignal;
  }
  return AbortSignal.any([timeoutSignal, externalSignal]);
}

function getSupportedReasoningForModel(providerId: ProviderId, modelId: string): ReadonlyArray<ReasoningLevel> {
  const catalogEntry = PROVIDER_CATALOG[providerId].models.find((m) => m.id === modelId);
  if (catalogEntry) {
    return catalogEntry.supportedReasoningLevels;
  }
  if (providerId === 'gemini' && /^gemini-2\.5/i.test(modelId)) {
    return ['auto', 'fast', 'medium', 'high', 'extra_high'];
  }
  return [];
}

const GEMINI_BUDGET_BY_LEVEL: Record<ReasoningLevel, number | null> = {
  auto: -1,
  fast: 0,
  medium: 2048,
  high: 8192,
  extra_high: 24576
};

interface GeminiRawPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
  };
}

interface GeminiRawResponse {
  modelVersion?: string;
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: GeminiRawPart[];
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

export class GeminiRestAdapter implements ProviderRuntimeAdapter {
  readonly providerId = 'gemini' as const;
  readonly displayName = 'Google Gemini API';

  private readonly baseUrl: string;
  private readonly vault: EphemeralProcessMemoryVault;
  private readonly redactor: SecretRedactor;

  constructor(options: {
    vault: EphemeralProcessMemoryVault;
    redactor: SecretRedactor;
    baseUrl?: string;
  }) {
    this.baseUrl = (options.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    this.vault = options.vault;
    this.redactor = options.redactor;
  }

  async complete(
    request: ModelCompletionRequest,
    privacyPolicy: PrivacyRuntimePolicy,
    signal?: AbortSignal
  ): Promise<ModelCompletionResponse> {
    enforcePrivacyEgressGate(this.providerId, 'cloud', request, privacyPolicy);

    const apiKey = this.vault.resolveSecretForProviderAdapterOnly(this.providerId);
    if (!apiKey) {
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'auth_missing_key',
        message: 'No API key is staged in session memory for Google Gemini.',
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    const supportedReasoning = getSupportedReasoningForModel(this.providerId, request.modelId);
    const reasoning = resolveReasoningCapability(request.reasoningLevel, supportedReasoning);

    const systemParts = request.messages.filter((m) => m.role === 'system').map((m) => m.content);
    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];

    for (const msg of request.messages) {
      if (msg.role === 'system') continue;

      if (msg.role === 'user') {
        contents.push({
          role: 'user',
          parts: [{ text: msg.content }]
        });
        continue;
      }

      if (msg.role === 'assistant') {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.content.length > 0) {
          parts.push({ text: msg.content });
        }
        for (const tc of msg.toolCalls ?? []) {
          const partObj: Record<string, unknown> = {
            functionCall: {
              name: tc.toolName,
              args: safeParseJsonObject(tc.argumentsJson)
            }
          };
          if (tc.thoughtSignature) {
            partObj.thoughtSignature = tc.thoughtSignature;
          }
          parts.push(partObj);
        }
        if (parts.length > 0) {
          contents.push({ role: 'model', parts });
        }
        continue;
      }

      if (msg.role === 'tool') {
        const fnRespPart: Record<string, unknown> = {
          functionResponse: {
            name: msg.toolName ?? 'tool',
            response: {
              result: msg.content
            }
          }
        };
        const prev = contents[contents.length - 1];
        if (prev && prev.role === 'user' && prev.parts.every((p) => 'functionResponse' in p)) {
          prev.parts.push(fnRespPart);
        } else {
          contents.push({
            role: 'user',
            parts: [fnRespPart]
          });
        }
      }
    }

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
      contents,
      generationConfig
    };

    if (systemParts.length > 0) {
      body.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
    }

    if (request.scopedTools && request.scopedTools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.scopedTools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.jsonSchema
          }))
        }
      ];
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
        signal: combineSignals(request.timeoutMs ?? 30_000, signal)
      });
    } catch (err) {
      if (signal?.aborted) {
        throw new NormalizedProviderError({
          providerId: this.providerId,
          code: 'request_cancelled',
          message: 'Gemini request was cancelled by user.',
          retryableSameProvider: false,
          fallbackEligible: false
        });
      }
      const safeMsg = this.redactor.redactText(err instanceof Error ? err.message : String(err));
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'network_unreachable',
        message: `Cannot reach Gemini API endpoint: ${safeMsg}`,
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
        message: 'Gemini returned a non-JSON response payload.',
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
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('');

    const toolCalls: ToolCallInvocation[] = parts
      .filter((p) => p.functionCall !== undefined)
      .map((p, idx) => {
        const inv: ToolCallInvocation = {
          id: `${request.requestId}-call-${idx + 1}`,
          toolName: p.functionCall!.name,
          argumentsJson: JSON.stringify(p.functionCall!.args ?? {})
        };
        if (p.thoughtSignature) {
          inv.thoughtSignature = p.thoughtSignature;
        }
        return inv;
      });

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

    if (status === 401 || (status === 400 && /api key not valid|invalid api key/i.test(safeMessage))) {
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
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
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

export class GroqRestAdapter implements ProviderRuntimeAdapter {
  readonly providerId = 'groq' as const;
  readonly displayName = 'Groq Cloud API';

  private readonly baseUrl: string;
  private readonly vault: EphemeralProcessMemoryVault;
  private readonly redactor: SecretRedactor;

  constructor(options: {
    vault: EphemeralProcessMemoryVault;
    redactor: SecretRedactor;
    baseUrl?: string;
  }) {
    this.baseUrl = (options.baseUrl ?? 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
    this.vault = options.vault;
    this.redactor = options.redactor;
  }

  async complete(
    request: ModelCompletionRequest,
    privacyPolicy: PrivacyRuntimePolicy,
    signal?: AbortSignal
  ): Promise<ModelCompletionResponse> {
    enforcePrivacyEgressGate(this.providerId, 'cloud', request, privacyPolicy);

    const apiKey = this.vault.resolveSecretForProviderAdapterOnly(this.providerId);
    if (!apiKey) {
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'auth_missing_key',
        message: 'No API key is staged in session memory for Groq.',
        retryableSameProvider: false,
        fallbackEligible: false
      });
    }

    const supportedReasoning = getSupportedReasoningForModel(this.providerId, request.modelId);
    const reasoning = resolveReasoningCapability(request.reasoningLevel, supportedReasoning);
    const effortMap: Record<string, 'low' | 'medium' | 'high'> = {
      fast: 'low',
      medium: 'medium',
      high: 'high'
    };

    const messagesPayload = request.messages.map((m) => {
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: 'assistant',
          content: m.content.length > 0 ? m.content : null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.toolName,
              arguments: tc.argumentsJson
            }
          }))
        };
      }
      if (m.role === 'tool') {
        return {
          role: 'tool',
          tool_call_id: m.toolCallId ?? 'call_unknown',
          content: m.content
        };
      }
      return {
        role: m.role,
        content: m.content
      };
    });

    const body: Record<string, unknown> = {
      model: request.modelId,
      messages: messagesPayload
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
    if (request.scopedTools && request.scopedTools.length > 0) {
      body.tools = request.scopedTools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.jsonSchema
        }
      }));
      body.tool_choice = 'auto';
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
        signal: combineSignals(request.timeoutMs ?? 30_000, signal)
      });
    } catch (err) {
      if (signal?.aborted) {
        throw new NormalizedProviderError({
          providerId: this.providerId,
          code: 'request_cancelled',
          message: 'Groq request was cancelled by user.',
          retryableSameProvider: false,
          fallbackEligible: false
        });
      }
      const safeMsg = this.redactor.redactText(err instanceof Error ? err.message : String(err));
      throw new NormalizedProviderError({
        providerId: this.providerId,
        code: 'network_unreachable',
        message: `Cannot reach Groq API endpoint: ${safeMsg}`,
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
        message: 'Groq returned a non-JSON response payload.',
        retryableSameProvider: false,
        fallbackEligible: res.status >= 500,
        quota
      });
    }

    if (!res.ok) {
      throw this.classifyHttpError(res.status, parsed, quota);
    }

    const choice = parsed.choices?.[0];
    const toolCalls: ToolCallInvocation[] = (choice?.message?.tool_calls ?? []).map((tc) => ({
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

    if (status === 404) {
      return new NormalizedProviderError({
        providerId: this.providerId,
        code: 'model_not_found',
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
