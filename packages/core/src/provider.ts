export type ProviderId = 'gemini' | 'groq';

export type ProviderConnectionStatus =
  | 'NOT_CONFIGURED'
  | 'VALIDATING'
  | 'CONNECTED'
  | 'ERROR'
  | 'UNAVAILABLE';

export type SecretPersistenceMode = 'ephemeral_process_memory';

export type ReasoningLevel = 'auto' | 'fast' | 'medium' | 'high' | 'extra_high';

export type ProviderLocality = 'cloud' | 'local';

export interface ModelCatalogEntry {
  id: string;
  label: string;
  supportsStructuredTools: boolean;
  supportedReasoningLevels: ReadonlyArray<ReasoningLevel>;
}

export interface ProviderCatalogDescriptor {
  providerId: ProviderId;
  displayName: string;
  locality: ProviderLocality;
  officialKeyPortalUrl: string;
  officialDocsUrl: string;
  privacyNoticeEn: string;
  privacyNoticeAr: string;
  defaultModelId: string;
  models: ReadonlyArray<ModelCatalogEntry>;
}

export const PROVIDER_CATALOG: Readonly<Record<ProviderId, ProviderCatalogDescriptor>> = {
  gemini: {
    providerId: 'gemini',
    displayName: 'Google Gemini API',
    locality: 'cloud',
    officialKeyPortalUrl: 'https://aistudio.google.com/apikey',
    officialDocsUrl: 'https://ai.google.dev/gemini-api/docs',
    privacyNoticeEn:
      'Sending workspace prompts and code excerpts to Google Gemini transmits selected task context over HTTPS to generativelanguage.googleapis.com under your Google AI Studio / Cloud billing & data-retention terms (free-tier and paid-tier retention policies differ; verify your account tier).',
    privacyNoticeAr:
      'إرسال الأوامر ومقتطفات الكود إلى Google Gemini ينقل سياق المهمة المحدد عبر HTTPS إلى generativelanguage.googleapis.com وفق شروط حسابك في Google AI Studio (تختلف سياسات الاحتفاظ بالبيانات بين الفئة المجانية والمدفوعة؛ راجع إعدادات حسابك).',
    defaultModelId: 'gemini-2.5-flash',
    models: [
      {
        id: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash',
        supportsStructuredTools: true,
        supportedReasoningLevels: ['auto', 'fast', 'medium', 'high', 'extra_high']
      },
      {
        id: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro',
        supportsStructuredTools: true,
        supportedReasoningLevels: ['auto', 'medium', 'high', 'extra_high']
      },
      {
        id: 'gemini-2.0-flash',
        label: 'Gemini 2.0 Flash',
        supportsStructuredTools: true,
        supportedReasoningLevels: []
      }
    ]
  },
  groq: {
    providerId: 'groq',
    displayName: 'Groq Cloud API',
    locality: 'cloud',
    officialKeyPortalUrl: 'https://console.groq.com/keys',
    officialDocsUrl: 'https://console.groq.com/docs/overview',
    privacyNoticeEn:
      'Sending workspace prompts and code excerpts to Groq transmits selected task context over HTTPS to api.groq.com under your Groq Cloud account data-handling and rate-limit policies.',
    privacyNoticeAr:
      'إرسال الأوامر ومقتطفات الكود إلى Groq ينقل سياق المهمة المحدد عبر HTTPS إلى api.groq.com وفق سياسات الخصوصية وحدود الاستخدام لحسابك في Groq Cloud.',
    defaultModelId: 'llama-3.3-70b-versatile',
    models: [
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B Versatile',
        supportsStructuredTools: true,
        supportedReasoningLevels: []
      },
      {
        id: 'qwen/qwen3-32b',
        label: 'Qwen 3 32B (Reasoning)',
        supportsStructuredTools: true,
        supportedReasoningLevels: ['fast', 'medium', 'high']
      },
      {
        id: 'llama-3.1-8b-instant',
        label: 'Llama 3.1 8B Instant',
        supportsStructuredTools: true,
        supportedReasoningLevels: []
      }
    ]
  }
};

export interface ToolCallInvocation {
  id: string;
  toolName: string;
  argumentsJson: string;
  thoughtSignature?: string;
}

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ReadonlyArray<ToolCallInvocation>;
  toolCallId?: string;
  toolName?: string;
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
      notice: `Model does not expose configurable reasoning levels; "${requested}" is ignored.`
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
        notice: `Requested reasoning "${requested}" is unsupported; downgraded to "${candidate}".`
      };
    }
  }

  return {
    requestedLevel: requested,
    effectiveLevel: supported[0]!,
    status: 'downgraded',
    notice: `Requested reasoning "${requested}" mapped to "${supported[0]}".`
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

export function emptyQuotaSnapshot(): ProviderQuotaSnapshot {
  return {
    source: 'not_exposed_by_provider',
    remainingRequests: null,
    remainingTokens: null,
    retryAfterMs: null
  };
}

export interface ModelCompletionResponse {
  requestId: string;
  providerId: ProviderId;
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
  | 'privacy_gate_blocked'
  | 'request_cancelled';

export class NormalizedProviderError extends Error {
  readonly providerId: ProviderId;
  readonly code: ProviderErrorCode;
  readonly httpStatus: number | null;
  readonly retryableSameProvider: boolean;
  readonly fallbackEligible: boolean;
  readonly quota: ProviderQuotaSnapshot;

  constructor(params: {
    providerId: ProviderId;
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
    this.quota = params.quota ?? emptyQuotaSnapshot();
  }
}

export interface PrivacyRuntimePolicy {
  localOnlyMode: boolean;
  acknowledgedCloudProviders: ReadonlySet<ProviderId>;
}

export function enforcePrivacyEgressGate(
  providerId: ProviderId,
  locality: ProviderLocality,
  request: ModelCompletionRequest,
  policy: PrivacyRuntimePolicy
): void {
  if (policy.localOnlyMode && locality === 'cloud') {
    throw new NormalizedProviderError({
      providerId,
      code: 'privacy_gate_blocked',
      message: `Cloud provider "${providerId}" is blocked while Local-Only Mode is active.`,
      retryableSameProvider: false,
      fallbackEligible: false
    });
  }

  if (locality === 'cloud' && request.containsProjectCode && !policy.acknowledgedCloudProviders.has(providerId)) {
    throw new NormalizedProviderError({
      providerId,
      code: 'privacy_gate_blocked',
      message: `Sending workspace code to "${providerId}" requires acknowledging the provider privacy notice first.`,
      retryableSameProvider: false,
      fallbackEligible: false
    });
  }
}

export interface ProviderStateSnapshot {
  providerId: ProviderId;
  displayName: string;
  status: ProviderConnectionStatus;
  hasSessionKey: boolean;
  keyFingerprintPrefix: string | null;
  secretPersistence: SecretPersistenceMode;
  privacyAcknowledged: boolean;
  selectedModelId: string;
  lastValidatedAtIso: string | null;
  lastValidatedModel: string | null;
  lastLatencyMs: number | null;
  lastErrorMessage: string | null;
  lastErrorCode: ProviderErrorCode | null;
  quota: ProviderQuotaSnapshot;
}
