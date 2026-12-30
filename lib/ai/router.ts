import { getPreferredModelIdEnv } from "./config.ts";
import {
  CATEGORY_THINKING_EFFORT,
  getRegisteredModel,
} from "./model-registry.ts";
import type {
  ChatMessageInput,
  ModelCategory,
  ModelConfig,
  ProviderAttemptTarget,
  ProviderId,
  RequestedMode,
  ThinkingEffort,
} from "./providers/types.ts";

export const AUTO_FALLBACK_CATEGORY: Record<ModelCategory, ModelCategory> = {
  reasoning: "general",
  coding: "general",
  general: "fast",
  fast: "general",
};

export interface AutoClassification {
  category: ModelCategory;
  confidence: "high" | "medium" | "low";
  reason: string;
}

export interface RouteDecision {
  requestedMode: RequestedMode;
  category: ModelCategory;
  autoRouted: boolean;
  confidence: "high" | "medium" | "low";
  reason: string;
}

interface CandidateSpec {
  provider: ProviderId;
  modelId: string;
  thinkingEffort?: ThinkingEffort;
  reason: string;
}

export const CATEGORY_PROVIDER_CHAINS: Record<
  ModelCategory,
  readonly CandidateSpec[]
> = {
  reasoning: [
    {
      provider: "gemini",
      modelId: "gemini-helium",
      thinkingEffort: "MAXIMUM",
      reason: "Primary verified free deep-reasoning model",
    },
    {
      provider: "groq",
      modelId: "openai/gpt-oss-120b",
      thinkingEffort: "HIGH",
      reason: "Verified free high-reasoning fallback",
    },
    {
      provider: "openrouter",
      modelId: "nvidia/nemotron-3-ultra-550b-a55b:free",
      thinkingEffort: "HIGH",
      reason: "Secondary verified free reasoning fallback",
    },
    {
      provider: "nvidia",
      modelId: "moonshotai/kimi-k3.1-pro",
      thinkingEffort: "HIGH",
      reason: "Disabled NVIDIA backup (excluded in zero-cost mode)",
    },
  ],
  coding: [
    {
      provider: "groq",
      modelId: "openai/gpt-oss-120b",
      thinkingEffort: "HIGH",
      reason: "Primary verified free coding model",
    },
    {
      provider: "groq",
      modelId: "qwen/qwen3.8-27b",
      thinkingEffort: "HIGH",
      reason: "Verified free coding alternative",
    },
    {
      provider: "gemini",
      modelId: "gemini-helium",
      thinkingEffort: "HIGH",
      reason: "Verified free long-context coding fallback",
    },
    {
      provider: "openrouter",
      modelId: "z-ai/glm-5.3:free",
      thinkingEffort: "HIGH",
      reason: "Secondary verified free coding fallback",
    },
    {
      provider: "nvidia",
      modelId: "z-ai/glm-5.3-flash",
      thinkingEffort: "HIGH",
      reason: "Disabled NVIDIA backup (excluded in zero-cost mode)",
    },
  ],
  general: [
    {
      provider: "gemini",
      modelId: "gemini-helium",
      thinkingEffort: "MEDIUM",
      reason: "Primary verified free general-purpose model",
    },
    {
      provider: "gemini",
      modelId: "gemini-3.8-flash",
      thinkingEffort: "MEDIUM",
      reason: "Verified free Flash general alternative",
    },
    {
      provider: "openrouter",
      modelId: "google/gemma-4-31b-it:free",
      thinkingEffort: "MEDIUM",
      reason: "Verified free OpenRouter general fallback",
    },
    {
      provider: "openrouter",
      modelId: "z-ai/glm-5.3:free",
      thinkingEffort: "MEDIUM",
      reason: "Secondary verified free general fallback",
    },
    {
      provider: "groq",
      modelId: "openai/gpt-oss-120b",
      thinkingEffort: "MEDIUM",
      reason: "Verified free Groq general fallback",
    },
    {
      provider: "nvidia",
      modelId: "qwen/qwen4-35b-a3b",
      thinkingEffort: "MEDIUM",
      reason: "Disabled NVIDIA backup (excluded in zero-cost mode)",
    },
  ],
  fast: [
    {
      provider: "groq",
      modelId: "openai/gpt-oss-20b",
      thinkingEffort: "LOW",
      reason: "Primary fastest verified free low-latency model",
    },
    {
      provider: "gemini",
      modelId: "gemini-3.5-flash-lite",
      thinkingEffort: "LOW",
      reason: "Verified free low-latency Gemini fallback",
    },
    {
      provider: "openrouter",
      modelId: "nvidia/nemotron-3.5-lightning:free",
      thinkingEffort: "LOW",
      reason: "Secondary verified free fast fallback",
    },
    {
      provider: "nvidia",
      modelId: "nvidia/nemotron-3.5-lightning-30b-a3b",
      thinkingEffort: "LOW",
      reason: "Disabled NVIDIA backup (excluded in zero-cost mode)",
    },
  ],
};

export function isModelCategory(value: unknown): value is ModelCategory {
  return (
    value === "reasoning" ||
    value === "coding" ||
    value === "general" ||
    value === "fast"
  );
}

export function isRequestedMode(value: unknown): value is RequestedMode {
  return value === "auto" || isModelCategory(value);
}

function getLatestUserText(messages: ChatMessageInput[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "user" && typeof messages[i]?.content === "string") {
      return messages[i].content.trim();
    }
  }
  return "";
}

function getPreviousUserText(messages: ChatMessageInput[]): string {
  let seenLatest = false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "user" && typeof messages[i]?.content === "string") {
      if (!seenLatest) {
        seenLatest = true;
      } else {
        return messages[i].content.trim();
      }
    }
  }
  return "";
}

function isConcreteCodingPrompt(text: string): boolean {
  if (/```[\s\S]*```/.test(text)) return true;
  if (
    /\b(stack trace|compiler error|syntaxerror|typeerror|referenceerror|nullpointerexception|traceback)\b/i.test(
      text
    )
  ) {
    return true;
  }
  if (
    /\b(fix|debug|refactor|implement|write|create|build|optimize|test)\b[\s\S]{0,60}\b(function|script|code|bug|endpoint|api route|component|hook|query|sql|regex|class|method|module|test|program)\b/i.test(
      text
    )
  ) {
    return true;
  }
  if (
    /\b(javascript|typescript|python|golang|rust|java|c\+\+|c#|sql|react|next\.?js|node\.?js|bash)\b[\s\S]{0,40}\b(bug|error|function|script|snippet|code|query|app)\b/i.test(
      text
    )
  ) {
    return true;
  }
  if (/\b(?:app|index|main|server|route)\.(?:js|ts|tsx|jsx|py|go|rs)\b/i.test(text)) {
    return true;
  }
  return false;
}

function isExplicitReasoningPrompt(text: string): boolean {
  if (
    /\b(prove|proof|theorem|lemma|derive|derivation|integral|derivative|determinant|eigenvalue|solve for [a-z]\b|solve this .* problem|compare and contrast|trade-?offs?|root cause|system design|first principles|step-?by-?step|bayesian|combinatorics|game theory|contradiction)\b/i.test(
      text
    )
  ) {
    return true;
  }
  // Multi-term / non-trivial arithmetic expressions (e.g. 284 * 37 + 19)
  if (/\b\d{2,}\s*[+\-*/^]\s*\d{2,}/.test(text)) {
    return true;
  }
  if (
    /\d+\s*[+\-*/]\s*\d+\s*[+\-*/]\s*\d+/.test(text)
  ) {
    return true;
  }
  if (
    text.length > 700 &&
    /\b(analyze|architecture|strategy|evaluate|why|trade-?off)\b/i.test(text)
  ) {
    return true;
  }
  return false;
}

function isSimpleFastPrompt(text: string): boolean {
  if (text.length > 120) return false;
  if (
    /^(hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|ok|okay)\b[!.\s]*$/i.test(
      text
    )
  ) {
    return true;
  }
  // Short exact factual/arithmetic lookups or translations
  if (/^what is \d+\s*[+\-*/]\s*\d+\??$/i.test(text)) return true;
  if (/^calculate \d+(?:\.\d+)?%\s+of\s+\d+\??$/i.test(text)) return true;
  if (/^what is the capital of\b/i.test(text)) return true;
  if (/^translate\b/i.test(text)) return true;
  if (/^convert \d+/i.test(text)) return true;
  if (/\b(tl;?dr|one-line|in one sentence|short answer|quick question)\b/i.test(text)) {
    return true;
  }
  return false;
}

/**
 * Deterministic, explainable intent classifier for Auto mode.
 * Distinguishes actual tasks from bare topical keywords and tracks
 * short conversational follow-ups.
 */
export function classifyAutoRequest(
  messages: ChatMessageInput[]
): AutoClassification {
  const latest = getLatestUserText(messages);
  if (!latest) {
    return {
      category: "general",
      confidence: "low",
      reason: "empty-prompt-default-general",
    };
  }

  // Analytical comparison/architecture requests take precedence over coding keywords
  // when phrasing is comparative/theoretical (e.g. "Compare and contrast two sorting algorithms").
  if (
    /\b(compare and contrast|trade-?offs?|root cause|prove|theorem|derivative|integral|determinant|solve for|solve this .* problem)\b/i.test(
      latest
    )
  ) {
    return {
      category: "reasoning",
      confidence: "high",
      reason: "analytical-or-mathematical-reasoning",
    };
  }

  if (isConcreteCodingPrompt(latest)) {
    return {
      category: "coding",
      confidence: "high",
      reason: "concrete-coding-or-debugging-intent",
    };
  }

  if (isExplicitReasoningPrompt(latest)) {
    return {
      category: "reasoning",
      confidence: "high",
      reason: "multi-step-reasoning-or-calculation",
    };
  }

  // Short follow-up inherits coding context from the prior user message.
  if (latest.length <= 160 && /\b(it|this|that|this function|edge case|fail|error|work)\b/i.test(latest)) {
    const prevUser = getPreviousUserText(messages);
    if (prevUser && isConcreteCodingPrompt(prevUser)) {
      return {
        category: "coding",
        confidence: "medium",
        reason: "coding-intent-follow-up-context",
      };
    }
  }

  if (isSimpleFastPrompt(latest)) {
    return {
      category: "fast",
      confidence: "high",
      reason: "simple-fast-factual-or-greeting",
    };
  }

  return {
    category: "general",
    confidence: "low",
    reason: "default-general-conversation",
  };
}

export function resolveRequestedMode(
  requestedMode: unknown,
  messages: ChatMessageInput[]
): RouteDecision | null {
  if (typeof requestedMode !== "string") return null;
  const normalized = requestedMode.trim().toLowerCase();
  if (!isRequestedMode(normalized)) return null;

  if (normalized === "auto") {
    const decision = classifyAutoRequest(messages);
    return {
      requestedMode: "auto",
      category: decision.category,
      autoRouted: true,
      confidence: decision.confidence,
      reason: decision.reason,
    };
  }

  return {
    requestedMode: normalized,
    category: normalized,
    autoRouted: false,
    confidence: "high",
    reason: `manual-mode-${normalized}`,
  };
}

function parseThinkingEffortEnv(
  raw: string | undefined,
  fallback: ThinkingEffort
): ThinkingEffort {
  if (!raw || !raw.trim()) return fallback;
  switch (raw.trim().toLowerCase()) {
    case "low":
    case "none":
    case "minimal":
      return "LOW";
    case "medium":
    case "default":
      return "MEDIUM";
    case "high":
      return "HIGH";
    case "max":
    case "maximum":
    case "xhigh":
      return "MAXIMUM";
    default:
      return fallback;
  }
}

const CATEGORY_DEFAULT_MAX_TOKENS: Record<ModelCategory, number> = {
  reasoning: 8192,
  coding: 8192,
  general: 4096,
  fast: 2048,
};

function parseMaxTokensEnv(
  category: ModelCategory,
  model: ModelConfig
): number {
  const upper = category.toUpperCase();
  const raw =
    process.env[`SHANKARGPT_${upper}_MAX_TOKENS`] ??
    process.env[`KOPPUGPT_${upper}_MAX_TOKENS`];
  const categoryDefault = Math.min(
    CATEGORY_DEFAULT_MAX_TOKENS[category],
    model.defaultMaxTokens,
    model.maxOutputTokens
  );
  if (!raw || !raw.trim()) {
    return categoryDefault;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return categoryDefault;
  }
  return Math.min(Math.floor(parsed), model.maxOutputTokens);
}

function buildUnverifiedOverridePlaceholder(
  provider: ProviderId,
  modelId: string,
  category: ModelCategory
): ModelConfig {
  return {
    id: modelId,
    provider,
    displayName: modelId,
    category,
    available: false,
    unavailableReason:
      "Configured override model is not in the verified free-tier allowlist.",
    lifecycleStatus: "restricted",
    contextWindow: 8192,
    maxOutputTokens: 4096,
    defaultMaxTokens: 4096,
    streamingSupported: true,
    reasoningSupported: false,
    supportedReasoningValues: [],
    reasoningStyle: "none",
    pricing: {
      promptUsdPer1M: null,
      completionUsdPer1M: null,
      verifiedFreeTier: false,
      verifiedOn: "2026-12-30",
      source: "Operator override not found in verified catalog",
    },
    paidAddOnsDisabled: true,
    quotaDefaults: { rpm: 0, rpd: 0, maxConcurrent: 0 },
  };
}

function cloneWithCategoryOverrides(
  base: ModelConfig,
  category: ModelCategory,
  effort: ThinkingEffort
): ModelConfig {
  const maxTokens = parseMaxTokensEnv(category, base);
  const legacyEffort =
    effort === "LOW" ? "low" : effort === "MAXIMUM" ? "max" : "high";
  return {
    ...base,
    defaultMaxTokens: maxTokens,
    reasoningEffort: legacyEffort,
  };
}

/**
 * Build the deterministic, ordered candidate chain for a requested mode.
 */
export function buildCandidateChain(
  requestedMode: RequestedMode,
  messages: ChatMessageInput[]
): {
  decision: RouteDecision;
  candidates: ProviderAttemptTarget[];
} {
  const decision = resolveRequestedMode(requestedMode, messages) ?? {
    requestedMode: "auto",
    category: "general",
    autoRouted: true,
    confidence: "low",
    reason: "default-general-conversation",
  };
  const category = decision.category;
  const upper = category.toUpperCase();
  const envEffortRaw =
    process.env[`SHANKARGPT_${upper}_REASONING_EFFORT`] ??
    process.env[`KOPPUGPT_${upper}_REASONING_EFFORT`];
  const baseEffort = parseThinkingEffortEnv(
    envEffortRaw,
    CATEGORY_THINKING_EFFORT[category]
  );

  const rawChain = CATEGORY_PROVIDER_CHAINS[category];
  const candidates: ProviderAttemptTarget[] = [];
  const seen = new Set<string>();

  const pushSpec = (
    provider: ProviderId,
    modelId: string,
    effort: ThinkingEffort,
    reason: string
  ) => {
    const key = `${provider}:${modelId}`;
    if (seen.has(key)) return;
    seen.add(key);
    const registered = getRegisteredModel(provider, modelId);
    const baseModel =
      registered ?? buildUnverifiedOverridePlaceholder(provider, modelId, category);
    candidates.push({
      category,
      model: cloneWithCategoryOverrides(baseModel, category, effort),
      thinkingEffort: effort,
      reason,
    });
  };

  const providerOrder: ProviderId[] = [];
  for (const spec of rawChain) {
    if (!providerOrder.includes(spec.provider)) {
      providerOrder.push(spec.provider);
    }
  }
  for (const provider of providerOrder) {
    const preferred = getPreferredModelIdEnv(category, provider);
    if (preferred) {
      pushSpec(
        provider,
        preferred,
        baseEffort,
        `Operator preferred model override for ${category} (${provider})`
      );
    }
  }

  for (const spec of rawChain) {
    const effort = envEffortRaw
      ? baseEffort
      : (spec.thinkingEffort ?? CATEGORY_THINKING_EFFORT[category]);
    pushSpec(spec.provider, spec.modelId, effort, spec.reason);
  }

  return { decision, candidates };
}

export function resolvePrimaryTarget(
  category: ModelCategory
): ProviderAttemptTarget {
  const { candidates } = buildCandidateChain(category, []);
  return candidates[0];
}
