import {
  getProviderApiKey,
  getProviderBaseUrl,
  isProviderEnabled,
  isZeroCostModeEnabled,
  verifyProviderAccountFreeTier,
} from "./config.ts";
import { getRegisteredModel } from "./model-registry.ts";
import { globalQuotaManager, type QuotaManager } from "./quota-manager.ts";
import type {
  ModelConfig,
  OutboundPaidAddOnFlags,
  ProviderId,
} from "./providers/types.ts";

export interface ZeroCostAuthorization {
  allowed: boolean;
  reason?: string;
  code?:
    | "ZERO_COST_MODE_REQUIRED"
    | "PROVIDER_DISABLED"
    | "MISSING_API_KEY"
    | "MODEL_NOT_ALLOWLISTED"
    | "MODEL_UNAVAILABLE"
    | "FREE_TIER_UNVERIFIED"
    | "NONZERO_OR_UNKNOWN_PRICING"
    | "INVALID_FREE_MODEL_ID"
    | "PAID_ADDON_BLOCKED"
    | "UNSAFE_PROVIDER_ENDPOINT"
    | "TOKEN_LIMIT_EXCEEDED"
    | "ACCOUNT_TIER_NOT_FREE"
    | "PROVIDER_AUTH_UNAVAILABLE"
    | "QUOTA_EXHAUSTED";
  retryAfterSeconds?: number;
}

export interface ZeroCostAuthorizeInput {
  provider: ProviderId;
  model: ModelConfig;
  requestedMaxTokens: number;
  addOns?: OutboundPaidAddOnFlags;
  quotaManager?: QuotaManager;
  /** Optional explicit override to test key presence cleanly in unit tests. */
  hasApiKeyOverride?: boolean;
}

const PAID_ADDON_KEYS: (keyof OutboundPaidAddOnFlags)[] = [
  "webSearch",
  "googleMapsGrounding",
  "paidPlugins",
  "paidFallback",
  "paidServiceTier",
];

/**
 * Mandatory fail-closed ₹0 authorization gate.
 * Every outbound provider call (primary or fallback) MUST pass all checks:
 *   1. Global zero-cost mode check
 *   2. Provider enabled check (and NVIDIA backup disabled in zero-cost mode)
 *   3. Server API key configured & endpoint HTTPS/loopback validated
 *   4. Exact model ID present in verified allowlist & marked available
 *   5. Provider-specific free-model ID invariant (e.g. OpenRouter :free suffix, never openrouter/free)
 *   6. Free-tier entitlement & $0 input/output pricing explicitly verified (unknown != 0)
 *   7. Paid add-ons/grounding/fallbacks verified disabled
 *   8. Requested maxTokens within verified model ceiling
 *   9. Account free-tier check & quota/rate reservation
 */
export async function authorizeZeroCostRequest(
  input: ZeroCostAuthorizeInput
): Promise<ZeroCostAuthorization> {
  const zeroCostMode = isZeroCostModeEnabled();
  const { provider, model, requestedMaxTokens, addOns } = input;
  const quota = input.quotaManager ?? globalQuotaManager;

  // 1. Verify global zero-cost mode is active.
  if (!zeroCostMode) {
    return {
      allowed: false,
      code: "ZERO_COST_MODE_REQUIRED",
      reason: "Global ₹0 zero-cost mode must remain enabled.",
    };
  }

  // 2. Verify provider is enabled (NVIDIA backup cannot run under zero-cost mode).
  if (!isProviderEnabled(provider)) {
    return {
      allowed: false,
      code: "PROVIDER_DISABLED",
      reason: `Provider ${provider} is disabled.`,
    };
  }

  // 3. Verify API key presence on server and safe endpoint.
  const hasKey =
    input.hasApiKeyOverride !== undefined
      ? input.hasApiKeyOverride
      : Boolean(getProviderApiKey(provider));
  if (!hasKey) {
    return {
      allowed: false,
      code: "MISSING_API_KEY",
      reason: `API key for provider ${provider} is not configured.`,
    };
  }

  const baseUrl = getProviderBaseUrl(provider);
  if (!baseUrl.startsWith("https://") && !baseUrl.startsWith("http://127.0.0.1") && !baseUrl.startsWith("http://localhost")) {
    return {
      allowed: false,
      code: "UNSAFE_PROVIDER_ENDPOINT",
      reason: "Provider endpoint failed transport security validation.",
    };
  }

  // 4. Verify exact model ID against server-side allowlist.
  const registered = getRegisteredModel(provider, model.id);
  if (!registered || registered.id !== model.id || registered.provider !== provider) {
    return {
      allowed: false,
      code: "MODEL_NOT_ALLOWLISTED",
      reason: "Requested model is not in the verified server allowlist.",
    };
  }

  if (!model.available || !registered.available) {
    return {
      allowed: false,
      code: "MODEL_UNAVAILABLE",
      reason: model.unavailableReason ?? "Model is marked unavailable.",
    };
  }

  // 5. OpenRouter strict `:free` suffix check (never dynamic openrouter/free, never un-suffixed paid slug).
  if (provider === "openrouter") {
    if (
      model.id === "openrouter/free" ||
      model.id === "openrouter/auto" ||
      !model.id.endsWith(":free")
    ) {
      return {
        allowed: false,
        code: "INVALID_FREE_MODEL_ID",
        reason: "OpenRouter requests require a specific verified :free model ID.",
      };
    }
  }

  // 6. Verify account tier assertion, free-tier entitlement, and exact ₹0 / $0 pricing.
  if (!verifyProviderAccountFreeTier(provider)) {
    return {
      allowed: false,
      code: "ACCOUNT_TIER_NOT_FREE",
      reason: `Provider ${provider} account tier is not verified as free.`,
    };
  }

  if (
    model.pricing.verifiedFreeTier !== true ||
    registered.pricing.verifiedFreeTier !== true
  ) {
    return {
      allowed: false,
      code: "FREE_TIER_UNVERIFIED",
      reason: "Free-tier entitlement is not verified for this model.",
    };
  }

  const promptPrice = model.pricing.promptUsdPer1M;
  const completionPrice = model.pricing.completionUsdPer1M;
  if (
    typeof promptPrice !== "number" ||
    !Number.isFinite(promptPrice) ||
    promptPrice !== 0 ||
    typeof completionPrice !== "number" ||
    !Number.isFinite(completionPrice) ||
    completionPrice !== 0
  ) {
    return {
      allowed: false,
      code: "NONZERO_OR_UNKNOWN_PRICING",
      reason: "Model pricing must be explicitly verified as 0 input and 0 output.",
    };
  }

  // 7. Verify no paid add-ons are enabled.
  if (!model.paidAddOnsDisabled) {
    return {
      allowed: false,
      code: "PAID_ADDON_BLOCKED",
      reason: "Model does not guarantee paid add-ons are disabled.",
    };
  }
  if (addOns) {
    for (const flag of PAID_ADDON_KEYS) {
      if (addOns[flag]) {
        return {
          allowed: false,
          code: "PAID_ADDON_BLOCKED",
          reason: `Paid add-on (${flag}) is blocked in zero-cost mode.`,
        };
      }
    }
  }

  // 8. Verify output token limit stays within verified bounds.
  if (
    !Number.isFinite(requestedMaxTokens) ||
    requestedMaxTokens <= 0 ||
    requestedMaxTokens > model.maxOutputTokens
  ) {
    return {
      allowed: false,
      code: "TOKEN_LIMIT_EXCEEDED",
      reason: "Requested max_tokens exceeds verified model ceiling.",
    };
  }

  // 9. Verify conservative quota & concurrency restrictions (and reserve slot).
  const quotaCheck = await quota.acquire(provider, model.quotaDefaults);
  if (!quotaCheck.allowed) {
    if (quotaCheck.reason === "provider_auth_blocked") {
      return {
        allowed: false,
        code: "PROVIDER_AUTH_UNAVAILABLE",
        reason: "Provider credentials are temporarily unavailable.",
        retryAfterSeconds: quotaCheck.retryAfterSeconds,
      };
    }
    return {
      allowed: false,
      code: "QUOTA_EXHAUSTED",
      reason: quotaCheck.reason ?? "Provider quota limit reached.",
      retryAfterSeconds: quotaCheck.retryAfterSeconds,
    };
  }

  return { allowed: true };
}
