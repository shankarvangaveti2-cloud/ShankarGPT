import type {
  ModelCategory,
  ModelConfig,
  ProviderId,
  ThinkingEffort,
} from "./providers/types";

/**
 * Verified model catalog (verified against official provider docs & live catalogs on 2026-12-30).
 *
 * Every model entry records explicit pricing, verification date, context window,
 * max output tokens, supported thinking-effort values, and conservative free-tier
 * quota limits. No paid model or unverified endpoint is marked eligible for zero-cost routing.
 */
export const VERIFIED_MODEL_REGISTRY: Record<string, ModelConfig> = {
  // --- Google AI Studio (Gemini API Free Tier) ---------------------------
  "gemini:gemini-helium": {
    id: "gemini-helium",
    provider: "gemini",
    displayName: "Gemini Helium",
    category: "reasoning",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["minimal", "low", "medium", "high", "xhigh"],
    reasoningStyle: "gemini-openai-effort",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "ai.google.dev/gemini-api/docs/models/gemini-helium (Free Tier: Free of charge)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 10,
      rpd: 200,
      tpm: 250_000,
      maxConcurrent: 4,
    },
    eligibilityNote:
      "Google AI Studio Free Tier (input & output free of charge; Google Search/Maps grounding disabled).",
  },

  "gemini:gemini-3.8-flash": {
    id: "gemini-3.8-flash",
    provider: "gemini",
    displayName: "Gemini 3.8 Flash",
    category: "general",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 4096,
    streamingSupported: true,
    reasoningSupported: true,
    // Docs note: minimal returns 400 INVALID_ARGUMENT on gemini-3.8-flash.
    supportedReasoningValues: ["low", "medium", "high"],
    reasoningStyle: "gemini-openai-effort",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "ai.google.dev/gemini-api/docs/models/gemini-3.8-flash (Free Tier: Free of charge)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 10,
      rpd: 200,
      tpm: 250_000,
      maxConcurrent: 4,
    },
    eligibilityNote:
      "Google AI Studio Free Tier (input & output free of charge; Search/Maps grounding disabled).",
  },

  "gemini:gemini-3.5-flash-lite": {
    id: "gemini-3.5-flash-lite",
    provider: "gemini",
    displayName: "Gemini 3.5 Flash-Lite",
    category: "fast",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 2048,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "medium", "high"],
    reasoningStyle: "gemini-openai-effort",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite (Free Tier: Free of charge)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 12,
      rpd: 250,
      tpm: 250_000,
      maxConcurrent: 4,
    },
    eligibilityNote:
      "Google AI Studio Free Tier lightweight model (input & output free of charge).",
  },

  // Paid-only Gemini models explicitly recorded as unavailable for ₹0 routing:
  "gemini:gemini-4-carbon": {
    id: "gemini-4-carbon",
    provider: "gemini",
    displayName: "Gemini Carbon",
    category: "reasoning",
    available: false,
    unavailableReason: "Paid tier only (Free Tier: Not available in Google AI Studio docs).",
    lifecycleStatus: "current",
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "medium", "high"],
    reasoningStyle: "gemini-openai-effort",
    pricing: {
      promptUsdPer1M: 4.0,
      completionUsdPer1M: 20.0,
      verifiedFreeTier: false,
      verifiedOn: "2026-12-30",
      source: "ai.google.dev/gemini-api/docs/pricing",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: { rpm: 0, rpd: 0, maxConcurrent: 0 },
  },

  "gemini:gemini-4-neon": {
    id: "gemini-4-neon",
    provider: "gemini",
    displayName: "Gemini Neon",
    category: "reasoning",
    available: false,
    unavailableReason: "Paid tier only (Free Tier: Not available in Google AI Studio docs).",
    lifecycleStatus: "current",
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "medium", "high", "xhigh"],
    reasoningStyle: "gemini-openai-effort",
    pricing: {
      promptUsdPer1M: 3.0,
      completionUsdPer1M: 15.0,
      verifiedFreeTier: false,
      verifiedOn: "2026-12-30",
      source: "aistudio.google.com/docs/models/gemini-4-neon",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: { rpm: 0, rpd: 0, maxConcurrent: 0 },
  },

  // --- Groq (Free Plan verified models) ----------------------------------
  "groq:openai/gpt-oss-120b": {
    id: "openai/gpt-oss-120b",
    provider: "groq",
    displayName: "GPT-OSS 120B",
    category: "coding",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 131_072,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    // Docs: GPT-OSS supports low, medium, high (none/xhigh rejected with 400).
    supportedReasoningValues: ["low", "medium", "high"],
    reasoningStyle: "groq-gpt-oss",
    pricing: {
      // ₹0 on Groq Free Plan (10 RPM / 100 RPD / 8K TPM / 200K TPD);
      // paid Developer plan list price ($0.33/$0.71) does not apply on Free tier.
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "console.groq.com/docs/rate-limits (Free Plan Limits: 10 RPM, 100 RPD, 8K TPM, 200K TPD)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 8,
      rpd: 85,
      tpm: 7_500,
      tpd: 180_000,
      maxConcurrent: 3,
    },
    eligibilityNote:
      "Verified Free Plan production model on Groq (~500 tps, SWE-Bench 62.4%). Requires Free-tier Groq account.",
  },

  "groq:qwen/qwen3.8-27b": {
    id: "qwen/qwen3.8-27b",
    provider: "groq",
    displayName: "Qwen 3.8 27B",
    category: "coding",
    available: true,
    lifecycleStatus: "preview",
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["none", "default", "low", "medium", "high"],
    reasoningStyle: "groq-qwen3",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "console.groq.com/docs/rate-limits (Free Plan Limits: 10 RPM, 100 RPD, 8K TPM, 200K TPD)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 8,
      rpd: 85,
      tpm: 7_500,
      tpd: 180_000,
      maxConcurrent: 3,
    },
    eligibilityNote:
      "Verified Free Plan preview model on Groq (~450 tps, LiveCodeBench v6 90.3%). Requires Free-tier Groq account.",
  },

  "groq:openai/gpt-oss-20b": {
    id: "openai/gpt-oss-20b",
    provider: "groq",
    displayName: "GPT-OSS 20B",
    category: "fast",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 131_072,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 2048,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "medium", "high"],
    reasoningStyle: "groq-gpt-oss",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "console.groq.com/docs/rate-limits (Free Plan Limits: 10 RPM, 100 RPD, 8K TPM, 200K TPD)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 8,
      rpd: 85,
      tpm: 7_500,
      tpd: 180_000,
      maxConcurrent: 4,
    },
    eligibilityNote:
      "Fastest Free Plan production model on Groq (~1000 tps). Requires Free-tier Groq account.",
  },

  // --- OpenRouter (strictly verified :free endpoints, $0 prompt & completion) ---
  "openrouter:z-ai/glm-5.3:free": {
    id: "z-ai/glm-5.3:free",
    provider: "openrouter",
    displayName: "GLM 5.3 Free",
    category: "coding",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 1_048_576,
    maxOutputTokens: 131_072,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "medium", "high"],
    reasoningStyle: "openrouter-reasoning",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "openrouter.ai/api/v1/models & endpoints (Decart :free, prompt=0, completion=0)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 15,
      rpd: 45,
      maxConcurrent: 3,
    },
    firstContentBudgetMs: 20_000,
  },

  "openrouter:nvidia/nemotron-3-ultra-550b-a55b:free": {
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    provider: "openrouter",
    displayName: "Nemotron 3 Ultra Free",
    category: "reasoning",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "medium", "high"],
    reasoningStyle: "openrouter-reasoning",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "openrouter.ai/api/v1/models & endpoints (Nvidia :free, prompt=0, completion=0)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 15,
      rpd: 45,
      maxConcurrent: 3,
    },
  },

  "openrouter:google/gemma-4-31b-it:free": {
    id: "google/gemma-4-31b-it:free",
    provider: "openrouter",
    displayName: "Gemma 4 31B Free",
    category: "general",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 262_144,
    maxOutputTokens: 32_768,
    defaultMaxTokens: 4096,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: [],
    reasoningStyle: "openrouter-reasoning-toggle",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "openrouter.ai/api/v1/models & endpoints (Google AI Studio :free, prompt=0, completion=0)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 15,
      rpd: 45,
      maxConcurrent: 3,
    },
  },

  "openrouter:nvidia/nemotron-3.5-lightning:free": {
    id: "nvidia/nemotron-3.5-lightning:free",
    provider: "openrouter",
    displayName: "Nemotron 3.5 Lightning Free",
    category: "fast",
    available: true,
    lifecycleStatus: "current",
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    defaultMaxTokens: 2048,
    streamingSupported: true,
    reasoningSupported: true,
    // supported_parameters includes "reasoning", not "reasoning_effort".
    supportedReasoningValues: [],
    reasoningStyle: "openrouter-reasoning-toggle",
    pricing: {
      promptUsdPer1M: 0,
      completionUsdPer1M: 0,
      verifiedFreeTier: true,
      verifiedOn: "2026-12-30",
      source: "openrouter.ai/api/v1/models & endpoints (Nvidia :free, prompt=0, completion=0)",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: {
      rpm: 15,
      rpd: 45,
      maxConcurrent: 3,
    },
  },

  // --- NVIDIA NIM (Optional disabled backup; trial not guaranteed free) ---
  "nvidia:moonshotai/kimi-k3.1-pro": {
    id: "moonshotai/kimi-k3.1-pro",
    provider: "nvidia",
    displayName: "Kimi K3.1 Pro",
    name: "Shankar Reasoning",
    category: "reasoning",
    available: false,
    unavailableReason: "NVIDIA backup is disabled by default and trial tier is not guaranteed ₹0.",
    lifecycleStatus: "current",
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "high"],
    reasoningStyle: "nvidia-legacy",
    reasoningEffort: "high",
    includeUsageInStream: true,
    pricing: {
      promptUsdPer1M: null,
      completionUsdPer1M: null,
      verifiedFreeTier: false,
      verifiedOn: "2026-12-30",
      source: "NVIDIA NIM trial credits; permanent ₹0 status unverified",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: { rpm: 10, rpd: 100, maxConcurrent: 2 },
    endpointStatus: "nvidia-hosted",
    accessStatus: "unverified",
  },

  "nvidia:z-ai/glm-5.3-flash": {
    id: "z-ai/glm-5.3-flash",
    provider: "nvidia",
    displayName: "GLM-5.3-Flash",
    name: "Shankar Coding",
    category: "coding",
    available: false,
    unavailableReason: "NVIDIA backup is disabled by default and trial tier is not guaranteed ₹0.",
    lifecycleStatus: "current",
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    defaultMaxTokens: 8192,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: ["low", "high"],
    reasoningStyle: "nvidia-legacy",
    reasoningEffort: "high",
    chatTemplateKwargs: { clear_thinking: true },
    firstContentBudgetMs: 20_000,
    pricing: {
      promptUsdPer1M: null,
      completionUsdPer1M: null,
      verifiedFreeTier: false,
      verifiedOn: "2026-12-30",
      source: "NVIDIA NIM trial endpoint; permanent ₹0 status unverified",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: { rpm: 10, rpd: 100, maxConcurrent: 2 },
    endpointStatus: "nvidia-hosted-free",
    accessStatus: "live_success",
  },

  "nvidia:qwen/qwen4-35b-a3b": {
    id: "qwen/qwen4-35b-a3b",
    provider: "nvidia",
    displayName: "Qwen4-35B-A3B",
    name: "Shankar General",
    category: "general",
    available: false,
    unavailableReason: "NVIDIA backup is disabled by default and trial tier is not guaranteed ₹0.",
    lifecycleStatus: "current",
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    defaultMaxTokens: 4096,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: [],
    reasoningStyle: "nvidia-legacy",
    pricing: {
      promptUsdPer1M: null,
      completionUsdPer1M: null,
      verifiedFreeTier: false,
      verifiedOn: "2026-12-30",
      source: "NVIDIA NIM trial endpoint; permanent ₹0 status unverified",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: { rpm: 10, rpd: 100, maxConcurrent: 2 },
    endpointStatus: "nvidia-hosted",
    accessStatus: "live_success",
  },

  "nvidia:nvidia/nemotron-3.5-lightning-30b-a3b": {
    id: "nvidia/nemotron-3.5-lightning-30b-a3b",
    provider: "nvidia",
    displayName: "Nemotron 3.5 Lightning 30B A3B",
    name: "Shankar Fast",
    category: "fast",
    available: false,
    unavailableReason: "NVIDIA backup is disabled by default and trial tier is not guaranteed ₹0.",
    lifecycleStatus: "current",
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    defaultMaxTokens: 2048,
    streamingSupported: true,
    reasoningSupported: true,
    supportedReasoningValues: [],
    reasoningStyle: "nvidia-legacy",
    reasoningBudget: 1024,
    pricing: {
      promptUsdPer1M: null,
      completionUsdPer1M: null,
      verifiedFreeTier: false,
      verifiedOn: "2026-12-30",
      source: "NVIDIA NIM trial endpoint; permanent ₹0 status unverified",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: { rpm: 10, rpd: 100, maxConcurrent: 2 },
    endpointStatus: "nvidia-hosted",
    accessStatus: "unverified",
  },
};

export const CATEGORY_THINKING_EFFORT: Record<ModelCategory, ThinkingEffort> = {
  reasoning: "MAXIMUM",
  coding: "HIGH",
  general: "MEDIUM",
  fast: "LOW",
};

export function getRegisteredModel(
  provider: ProviderId,
  modelId: string
): ModelConfig | null {
  return VERIFIED_MODEL_REGISTRY[`${provider}:${modelId}`] ?? null;
}

export function listRegisteredModels(provider?: ProviderId): ModelConfig[] {
  const all = Object.values(VERIFIED_MODEL_REGISTRY);
  return provider ? all.filter(model => model.provider === provider) : all;
}

/**
 * Translate ShankarGPT's provider-independent ThinkingEffort into exact,
 * model-documented request parameters. Never emits unsupported fields or
 * unsupported enum values.
 */
export function mapThinkingEffortParams(
  model: ModelConfig,
  effort: ThinkingEffort
): Record<string, unknown> {
  if (!model.reasoningSupported || model.reasoningStyle === "none") {
    return {};
  }

  const pickSupported = (candidates: string[]): string | undefined =>
    candidates.find(value => model.supportedReasoningValues.includes(value));

  switch (model.reasoningStyle) {
    case "gemini-openai-effort": {
      const order: Record<ThinkingEffort, string[]> = {
        LOW: ["minimal", "low", "medium"],
        MEDIUM: ["medium", "low", "high"],
        HIGH: ["high", "medium"],
        MAXIMUM: ["xhigh", "high", "medium"],
      };
      const mapped = pickSupported(order[effort]);
      return mapped ? { reasoning_effort: mapped } : {};
    }

    case "groq-gpt-oss": {
      const order: Record<ThinkingEffort, string[]> = {
        LOW: ["low", "medium"],
        MEDIUM: ["medium", "low", "high"],
        HIGH: ["high", "medium"],
        MAXIMUM: ["high", "medium"],
      };
      const mapped = pickSupported(order[effort]);
      // Hide private reasoning traces from user-facing output.
      return {
        ...(mapped ? { reasoning_effort: mapped } : {}),
        include_reasoning: false,
      };
    }

    case "groq-qwen3": {
      const order: Record<ThinkingEffort, string[]> = {
        LOW: ["none", "default", "low"],
        MEDIUM: ["medium", "low", "high"],
        HIGH: ["high", "medium"],
        MAXIMUM: ["high", "medium"],
      };
      const mapped = pickSupported(order[effort]);
      // Docs: reasoning_format and include_reasoning are mutually exclusive on Groq.
      return {
        ...(mapped ? { reasoning_effort: mapped } : {}),
        reasoning_format: "hidden",
      };
    }

    case "openrouter-reasoning": {
      const order: Record<ThinkingEffort, string[]> = {
        LOW: ["low", "medium"],
        MEDIUM: ["medium", "low", "high"],
        HIGH: ["high", "medium"],
        MAXIMUM: ["high", "medium"],
      };
      const mapped = pickSupported(order[effort]);
      return mapped
        ? { reasoning: { effort: mapped, exclude: true } }
        : { reasoning: { exclude: true } };
    }

    case "openrouter-reasoning-toggle":
      return effort === "LOW"
        ? { reasoning: { enabled: false, exclude: true } }
        : { reasoning: { enabled: true, exclude: true } };

    case "nvidia-legacy":
      return {
        ...(model.reasoningEffort ? { reasoning_effort: model.reasoningEffort } : {}),
        ...(model.reasoningBudget ? { reasoning_budget: model.reasoningBudget } : {}),
        ...(model.chatTemplateKwargs
          ? { chat_template_kwargs: model.chatTemplateKwargs }
          : {}),
        ...(model.includeUsageInStream
          ? { stream_options: { include_usage: true } }
          : {}),
      };
  }
}
