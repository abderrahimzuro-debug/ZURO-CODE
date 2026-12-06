import type { VaultHandle } from '../exp03-secret-protection/secret-guard.ts';

export type ReasoningLevel = 'auto' | 'fast' | 'medium' | 'high' | 'extra_high';

export type ProviderLocality = 'cloud' | 'local';

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
}

export interface ScopedToolDefinition {
  name: string;
  description: string;
  jsonSchema: Record<string, unknown>;
}

export interface ModelCompletionRequest {
  requestId: string;
  modelId: string;
  messages: ReadonlyArray<ProviderMessage>;
  reasoningLevel: ReasoningLevel;
  maxOutputTokens?: number;
  temperature?: number;
  scopedTools?: ReadonlyArray<ScopedToolDefinition>;
  containsProjectCode: boolean;
  timeoutMs?: number;
}

export interface ReasoningResolution {
  requestedLevel: ReasoningLevel;
  effectiveLevel: ReasoningLevel | null;
  status: 'exact' | 'downgraded' | 'unsupported_ignored';
  notice: string | null;
}

const REASONING_ORDER: ReadonlyArray<ReasoningLevel> = ['fast', 'medium', 'high', 'extra_high'];

export function resolveReasoningCapability(
  requested: ReasoningLevel,
  supported: ReadonlyArray<ReasoningLevel>
): ReasoningResolution {
  if (supported.length === 0) {
    return {
      requestedLevel: requested,
      effectiveLevel: null,
      status: 'unsupported_ignored',
      notice: `Model does not expose configurable reasoning levels; "${requested}" cannot be applied.`
    };
  }

  if (supported.includes(requested)) {
    return {
      requestedLevel: requested,
      effectiveLevel: requested,
      status: 'exact',
      notice: null
    };
  }

  if (requested === 'auto') {
    const fallbackAuto = supported.includes('medium') ? 'medium' : supported[0]!;
    return {
      requestedLevel: requested,
      effectiveLevel: fallbackAuto,
      status: 'downgraded',
      notice: `Model has no native "auto" mode; mapped to "${fallbackAuto}".`
    };
  }

  const reqIdx = REASONING_ORDER.indexOf(requested);
  for (let i = reqIdx - 1; i >= 0; i--) {
    const candidate = REASONING_ORDER[i]!;
    if (supported.includes(candidate)) {
      return {
        requestedLevel: requested,
        effectiveLevel: candidate,
        status: 'downgraded',
        notice: `Requested reasoning "${requested}" is unsupported by this model; downgraded to "${candidate}".`
      };
    }
  }

  return {
    requestedLevel: requested,
    effectiveLevel: supported[0]!,
    status: 'downgraded',
    notice: `Requested reasoning "${requested}" mapped to supported level "${supported[0]}".`
  };
}

export interface TokenUsageMetrics {
  usageSource: 'provider_reported' | 'unavailable';
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedInputTokens: number | null;
  reasoningTokens: number | null;
}

export function unavailableUsageMetrics(): TokenUsageMetrics {
  return {
    usageSource: 'unavailable',
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    cachedInputTokens: null,
    reasoningTokens: null
  };
}

export interface ProviderQuotaSnapshot {
  source: 'response_headers' | 'error_payload' | 'not_exposed_by_provider';
  remainingRequests: number | null;
  remainingTokens: number | null;
  retryAfterMs: number | null;
}

export interface ToolCallInvocation {
  id: string;
  toolName: string;
  argumentsJson: string;
}

export interface ModelCompletionResponse {
  requestId: string;
  providerId: string;
  modelVersion: string;
  text: string;
  toolCalls: ReadonlyArray<ToolCallInvocation>;
  finishReason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'unknown';
  latencyMs: number;
  reasoning: ReasoningResolution;
  usage: TokenUsageMetrics;
  quota: ProviderQuotaSnapshot;
}

export type ProviderErrorCode =
  | 'auth_invalid_key'
  | 'auth_missing_key'
  | 'permission_or_region_denied'
  | 'rate_limit_transient'
  | 'quota_exhausted'
  | 'context_length_exceeded'
  | 'model_not_found'
  | 'provider_overloaded_or_5xx'
  | 'malformed_provider_response'
  | 'network_unreachable'
  | 'privacy_gate_blocked';

export class NormalizedProviderError extends Error {
  readonly providerId: string;
  readonly code: ProviderErrorCode;
  readonly httpStatus: number | null;
  readonly retryableSameProvider: boolean;
  readonly fallbackEligible: boolean;
  readonly quota: ProviderQuotaSnapshot;

  constructor(params: {
    providerId: string;
    code: ProviderErrorCode;
    message: string;
    httpStatus?: number | null;
    retryableSameProvider: boolean;
    fallbackEligible: boolean;
    quota?: ProviderQuotaSnapshot;
  }) {
    super(params.message);
    this.name = 'NormalizedProviderError';
    this.providerId = params.providerId;
    this.code = params.code;
    this.httpStatus = params.httpStatus ?? null;
    this.retryableSameProvider = params.retryableSameProvider;
    this.fallbackEligible = params.fallbackEligible;
    this.quota = params.quota ?? {
      source: 'not_exposed_by_provider',
      remainingRequests: null,
      remainingTokens: null,
      retryAfterMs: null
    };
  }
}

export interface PrivacyRuntimePolicy {
  localOnlyMode: boolean;
  acknowledgedCloudProviders: ReadonlySet<string>;
}

export function enforcePrivacyEgressGate(
  providerId: string,
  locality: ProviderLocality,
  request: ModelCompletionRequest,
  policy: PrivacyRuntimePolicy
): void {
  if (policy.localOnlyMode && locality === 'cloud') {
    throw new NormalizedProviderError({
      providerId,
      code: 'privacy_gate_blocked',
      message: `Cloud provider "${providerId}" blocked because Local-Only Mode is active.`,
      retryableSameProvider: false,
      fallbackEligible: true // May fall back to a local Ollama adapter if configured
    });
  }

  if (locality === 'cloud' && request.containsProjectCode && !policy.acknowledgedCloudProviders.has(providerId)) {
    throw new NormalizedProviderError({
      providerId,
      code: 'privacy_gate_blocked',
      message: `Sending project code to "${providerId}" requires explicit user acknowledgment of provider privacy/retention terms.`,
      retryableSameProvider: false,
      fallbackEligible: false
    });
  }
}

export type FallbackAction =
  | { action: 'retry_same_provider'; delayMs: number; reason: string }
  | { action: 'switch_provider'; preserveTaskSummary: true; reason: string }
  | { action: 'compact_context_and_retry'; reason: string }
  | { action: 'halt_and_prompt_user'; persistTaskCheckpoint: true; reason: string };

export function evaluateSmartFallback(
  error: NormalizedProviderError,
  attemptNumber: number,
  hasHealthyAlternativeProvider: boolean
): FallbackAction {
  if (error.code === 'auth_invalid_key' || error.code === 'auth_missing_key') {
    return {
      action: 'halt_and_prompt_user',
      persistTaskCheckpoint: true,
      reason: `Credential error (${error.code}) on "${error.providerId}"; do not silently mask broken API keys.`
    };
  }

  if (error.code === 'context_length_exceeded') {
    return {
      action: 'compact_context_and_retry',
      reason: 'Prompt exceeded model context window; invoke Context Engine compaction before retry.'
    };
  }

  if (error.code === 'rate_limit_transient' && attemptNumber === 1) {
    const waitMs = error.quota.retryAfterMs ?? 2000;
    if (waitMs <= 10_000) {
      return {
        action: 'retry_same_provider',
        delayMs: waitMs,
        reason: `Transient HTTP 429 rate limit; honouring retry-after (${waitMs}ms) before switching models.`
      };
    }
  }

  if (error.fallbackEligible && hasHealthyAlternativeProvider) {
    return {
      action: 'switch_provider',
      preserveTaskSummary: true,
      reason: `Switching to backup provider due to ${error.code} on "${error.providerId}".`
    };
  }

  return {
    action: 'halt_and_prompt_user',
    persistTaskCheckpoint: true,
    reason: `No eligible fallback available for ${error.code}; task state persisted for safe resumption.`
  };
}

export interface ProviderAdapter {
  readonly providerId: string;
  readonly displayName: string;
  readonly locality: ProviderLocality;
  readonly officialKeyPortalUrl: string;
  readonly officialDocsUrl: string;
  complete(
    request: ModelCompletionRequest,
    credentialHandle: VaultHandle | null,
    privacyPolicy: PrivacyRuntimePolicy
  ): Promise<ModelCompletionResponse>;
}
