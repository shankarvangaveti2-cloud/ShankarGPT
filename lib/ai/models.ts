import {
  CATEGORY_THINKING_EFFORT,
  listRegisteredModels,
  mapThinkingEffortParams,
} from "./model-registry.ts";
import type {
  ModelCategory,
  ModelConfig as RegistryModelConfig,
  ProviderId,
  RequestedMode,
  ThinkingEffort,
} from "./providers/types.ts";
import {
  AUTO_FALLBACK_CATEGORY,
  buildCandidateChain,
  classifyAutoRequest,
  isModelCategory,
  isRequestedMode,
  resolvePrimaryTarget,
  resolveRequestedMode as routerResolveRequestedMode,
  type RouteDecision,
} from "./router.ts";

export type {
  ModelCategory,
  ProviderId,
  RequestedMode,
  RouteDecision,
  ThinkingEffort,
};

export interface ModelConfig extends RegistryModelConfig {
  /** Legacy alias for synchronous response token ceiling. */
  maxTokens: number;
  /** User-facing ShankarGPT mode label (never exposes provider/model IDs). */
  name: string;
}

export interface BenchmarkCandidate extends ModelConfig {
  label: string;
  vendor: string;
  status: "production" | "challenger";
  params: Record<string, unknown>;
}

export type ResolvedModel = ModelConfig;

export {
  AUTO_FALLBACK_CATEGORY,
  CATEGORY_THINKING_EFFORT,
  classifyAutoRequest,
  isModelCategory,
  isRequestedMode,
};

export function resolveRequestedMode(
  requestedMode: unknown,
  messages: { role: string; content: string }[]
) {
  const decision = routerResolveRequestedMode(requestedMode, messages);
  if (!decision) return null;
  const { candidates } = buildCandidateChain(decision.category, messages);
  const model = toCompatModel(
    candidates[0]?.model ?? resolvePrimaryTarget(decision.category).model
  );
  return { ...decision, model };
}

export const MODEL_ID_HEADER = "x-shankargpt-model-id";
export const MODEL_NAME_HEADER = "x-shankargpt-model-name";
export const REQUESTED_MODE_HEADER = "x-shankargpt-requested-mode";
export const MODEL_CATEGORY_HEADER = "x-shankargpt-category";
export const AUTO_ROUTED_HEADER = "x-shankargpt-auto-routed";
export const FALLBACK_USED_HEADER = "x-shankargpt-fallback-used";
export const FALLBACK_FROM_MODEL_ID_HEADER = "x-shankargpt-fallback-from-model-id";

export const CATEGORY_DISPLAY_LABELS: Record<ModelCategory, string> = {
  reasoning: "Shankar Reasoning",
  coding: "Shankar Coding",
  general: "Shankar General",
  fast: "Shankar Fast",
};

export function toCompatModel(model: RegistryModelConfig): ModelConfig {
  return {
    ...model,
    maxTokens: Math.min(model.defaultMaxTokens, model.maxOutputTokens),
    name: model.name ?? CATEGORY_DISPLAY_LABELS[model.category],
  };
}

/**
 * Primary verified zero-cost model assignment per ShankarGPT mode.
 * Dynamic routing & fallback chains live in lib/ai/router.ts.
 */
export const AVAILABLE_MODELS: Record<ModelCategory, ModelConfig> = {
  reasoning: toCompatModel(resolvePrimaryTarget("reasoning").model),
  coding: toCompatModel(resolvePrimaryTarget("coding").model),
  general: toCompatModel(resolvePrimaryTarget("general").model),
  fast: toCompatModel(resolvePrimaryTarget("fast").model),
};

export const BENCHMARK_CANDIDATES: BenchmarkCandidate[] = listRegisteredModels()
  .filter(m => m.available && m.pricing.verifiedFreeTier)
  .map(m => {
    const compat = toCompatModel(m);
    const primary = AVAILABLE_MODELS[m.category];
    const isProduction =
      primary.id === m.id && primary.provider === m.provider;
    return {
      ...compat,
      label: m.displayName,
      vendor: m.provider,
      status: isProduction ? "production" : "challenger",
      params: mapThinkingEffortParams(
        m,
        CATEGORY_THINKING_EFFORT[m.category]
      ),
    };
  });

export function resolveModel(category: unknown): ModelConfig | null {
  if (!isModelCategory(category)) return null;
  const { candidates } = buildCandidateChain(category, []);
  const primary = candidates[0]?.model ?? resolvePrimaryTarget(category).model;
  return toCompatModel(primary);
}

export interface AttributionMetadata {
  modelId: string;
  modelName: string;
  requestedMode: RequestedMode;
  category: ModelCategory;
  autoRouted: boolean;
  fallbackUsed: boolean;
  fallbackFromModelId?: string;
}

export function attributionHeaders(
  meta: AttributionMetadata
): Record<string, string> {
  const headers: Record<string, string> = {
    [MODEL_ID_HEADER]: meta.modelId,
    [MODEL_NAME_HEADER]: meta.modelName,
    [REQUESTED_MODE_HEADER]: meta.requestedMode,
    [MODEL_CATEGORY_HEADER]: meta.category,
    [AUTO_ROUTED_HEADER]: meta.autoRouted ? "true" : "false",
  };
  if (meta.fallbackUsed) {
    headers[FALLBACK_USED_HEADER] = "true";
  }
  if (meta.fallbackFromModelId) {
    headers[FALLBACK_FROM_MODEL_ID_HEADER] = meta.fallbackFromModelId;
  }
  return headers;
}

export function attributionJson(meta: AttributionMetadata) {
  return {
    modelId: meta.modelId,
    modelName: meta.modelName,
    requestedMode: meta.requestedMode,
    category: meta.category,
    autoRouted: meta.autoRouted,
    fallbackUsed: meta.fallbackUsed,
    ...(meta.fallbackFromModelId
      ? { fallbackFromModelId: meta.fallbackFromModelId }
      : {}),
  };
}
