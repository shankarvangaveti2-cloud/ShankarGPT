export type ProviderId = "gemini" | "groq" | "openrouter" | "nvidia";

export type ModelCategory = "reasoning" | "coding" | "general" | "fast";

export type RequestedMode = ModelCategory | "auto";

export type ThinkingEffort = "LOW" | "MEDIUM" | "HIGH" | "MAXIMUM";

export type ProviderReasoningStyle =
  | "gemini-openai-effort"
  | "groq-gpt-oss"
  | "groq-qwen3"
  | "openrouter-reasoning"
  | "openrouter-reasoning-toggle"
  | "nvidia-legacy"
  | "none";

export interface VerifiedPricing {
  /** Verified USD per 1M input tokens on the configured free/zero-cost tier (must be 0). */
  promptUsdPer1M: number | null;
  /** Verified USD per 1M output tokens on the configured free/zero-cost tier (must be 0). */
  completionUsdPer1M: number | null;
  /** Explicitly true only when official provider docs/live catalog confirm a ₹0 free tier. */
  verifiedFreeTier: boolean;
  /** Date of verification (YYYY-MM-DD). */
  verifiedOn: string;
  /** Short provenance note (official docs or live catalog endpoint). */
  source: string;
}

export interface ProviderQuotaLimits {
  rpm: number;
  rpd: number;
  tpm?: number;
  tpd?: number;
  maxConcurrent: number;
}

export interface ModelConfig {
  id: string;
  provider: ProviderId;
  displayName: string;
  category: ModelCategory;
  /** Whether the model is active and eligible for routing. */
  available: boolean;
  unavailableReason?: string;
  /** Lifecycle status verified from provider documentation. */
  lifecycleStatus: "current" | "preview" | "deprecated" | "restricted";
  contextWindow: number;
  maxOutputTokens: number;
  /** Per-category synchronous response ceiling sent to the provider (clamped <= maxOutputTokens). */
  defaultMaxTokens: number;
  streamingSupported: boolean;
  reasoningSupported: boolean;
  /** Exact effort enum values accepted by the provider for this model. */
  supportedReasoningValues: readonly string[];
  reasoningStyle: ProviderReasoningStyle;
  pricing: VerifiedPricing;
  /** Paid add-ons/features must remain disabled at all times in zero-cost mode. */
  paidAddOnsDisabled: boolean;
  /** Conservative quota limits (never assuming maximum advertised ceilings). */
  quotaDefaults: ProviderQuotaLimits;
  /** Legacy NVIDIA compatibility fields (used only if optional backup adapter runs). */
  name?: string;
  reasoningEffort?: "low" | "high" | "max";
  reasoningBudget?: number;
  chatTemplateKwargs?: Record<string, unknown>;
  includeUsageInStream?: boolean;
  firstContentBudgetMs?: number;
  endpointStatus?:
    | "nvidia-hosted-free"
    | "nvidia-hosted"
    | "partner-only"
    | "unknown";
  accessStatus?: "unverified" | "live_success" | "live_denied";
  licenseNote?: string;
  eligibilityNote?: string;
}

export type ResolvedModel = ModelConfig;

export interface ChatMessageInput {
  role: string;
  content: string;
}

export interface ProviderAttemptTarget {
  category: ModelCategory;
  model: ModelConfig;
  thinkingEffort: ThinkingEffort;
  reason: string;
}

export interface OutboundPaidAddOnFlags {
  webSearch?: boolean;
  googleMapsGrounding?: boolean;
  paidPlugins?: boolean;
  paidFallback?: boolean;
  paidServiceTier?: boolean;
}

export interface ProviderRequestPayload {
  model: ModelConfig;
  messages: ChatMessageInput[];
  thinkingEffort: ThinkingEffort;
  maxTokens: number;
  signal: AbortSignal;
  addOns?: OutboundPaidAddOnFlags;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly label: string;
  isEnabled(): boolean;
  hasApiKey(): boolean;
  getBaseUrl(): string;
  sendChatStream(request: ProviderRequestPayload): Promise<Response>;
}

export interface NormalizedStreamDelta {
  content?: string;
  reportedModelId?: string;
  promptTokens?: number;
  completionTokens?: number;
  /** True when the frame carried internal reasoning only (never forwarded as visible content). */
  hadReasoning?: boolean;
}
