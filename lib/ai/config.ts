import type { ModelCategory, ProviderId } from "./providers/types";

function envBool(name: string, defaultValue: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") {
    return true;
  }
  if (normalized === "false" || normalized === "0" || normalized === "no") {
    return false;
  }
  // Fail-closed for security/cost flags when default is false, and keep safe default otherwise.
  return defaultValue;
}

function envPositiveInt(name: string, defaultValue: number): number {
  const raw = process.env[name];
  if (!raw || !raw.trim()) return defaultValue;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : defaultValue;
}

function trimEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

const OFFICIAL_PROVIDER_HOSTS: Record<ProviderId, readonly string[]> = {
  gemini: ["generativelanguage.googleapis.com"],
  groq: ["api.groq.com"],
  openrouter: ["openrouter.ai", "eu.openrouter.ai"],
  nvidia: ["integrate.api.nvidia.com"],
};

export const DEFAULT_PROVIDER_BASE_URLS: Record<ProviderId, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
};

/**
 * Validate a server-configured provider base URL against SSRF and plaintext
 * exfiltration risks. Only official provider HTTPS hosts (or explicit
 * loopback URLs for local mocks/tests) are accepted.
 */
export function resolveSafeProviderBaseUrl(
  provider: ProviderId,
  overrideEnvValue: string | undefined
): string {
  const fallback = DEFAULT_PROVIDER_BASE_URLS[provider];
  const candidate = overrideEnvValue?.trim();
  if (!candidate) return fallback;

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
    const isOfficialHost = OFFICIAL_PROVIDER_HOSTS[provider].includes(host);

    if (isLoopback && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
      return candidate.replace(/\/$/, "");
    }
    if (isOfficialHost && parsed.protocol === "https:") {
      return candidate.replace(/\/$/, "");
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function isZeroCostModeEnabled(): boolean {
  // Strictly fails closed: only explicit "false" can disable zero-cost mode.
  const raw = process.env.SHANKARGPT_ZERO_COST_MODE;
  if (raw === undefined || raw.trim() === "") return true;
  return raw.trim().toLowerCase() !== "false";
}

export function isProviderEnabled(provider: ProviderId): boolean {
  switch (provider) {
    case "gemini":
      return envBool("ENABLE_GEMINI", true);
    case "groq":
      return envBool("ENABLE_GROQ", true);
    case "openrouter":
      return envBool("ENABLE_OPENROUTER", true);
    case "nvidia":
      // Preserved as an optional disabled backup; defaults strictly to false.
      return envBool("ENABLE_NVIDIA_BACKUP", false);
  }
}

export function getProviderApiKey(provider: ProviderId): string {
  switch (provider) {
    case "gemini":
      return trimEnv("GEMINI_API_KEY");
    case "groq":
      return trimEnv("GROQ_API_KEY");
    case "openrouter":
      return trimEnv("OPENROUTER_API_KEY");
    case "nvidia":
      return trimEnv("NVIDIA_API_KEY");
  }
}

export function getProviderBaseUrl(provider: ProviderId): string {
  switch (provider) {
    case "gemini":
      return resolveSafeProviderBaseUrl("gemini", process.env.GEMINI_BASE_URL);
    case "groq":
      return resolveSafeProviderBaseUrl("groq", process.env.GROQ_BASE_URL);
    case "openrouter":
      return resolveSafeProviderBaseUrl(
        "openrouter",
        process.env.OPENROUTER_BASE_URL
      );
    case "nvidia":
      return resolveSafeProviderBaseUrl("nvidia", process.env.NVIDIA_BASE_URL);
  }
}

export function getPreferredModelIdEnv(
  category: ModelCategory,
  provider: ProviderId
): string | undefined {
  const key = `SHANKARGPT_${category.toUpperCase()}_${provider.toUpperCase()}_MODEL`;
  const val = trimEnv(key);
  if (val) return val;

  // Convenient provider-wide single overrides
  if (provider === "gemini" && category === "reasoning") {
    return trimEnv("GEMINI_REASONING_MODEL") || undefined;
  }
  if (provider === "gemini" && category === "general") {
    return trimEnv("GEMINI_GENERAL_MODEL") || undefined;
  }
  if (provider === "groq" && category === "coding") {
    return trimEnv("GROQ_CODING_MODEL") || undefined;
  }
  if (provider === "groq" && category === "fast") {
    return trimEnv("GROQ_FAST_MODEL") || undefined;
  }
  if (provider === "openrouter") {
    const specific = trimEnv(`OPENROUTER_${category.toUpperCase()}_MODEL`);
    if (specific) return specific;
    return trimEnv("OPENROUTER_FALLBACK_MODEL") || undefined;
  }
  return undefined;
}

export function getProviderQuotaConfig(
  provider: ProviderId,
  defaults: { rpm: number; rpd: number; maxConcurrent: number; tpm?: number; tpd?: number }
) {
  const upper = provider.toUpperCase();
  return {
    rpm: envPositiveInt(`SHANKARGPT_${upper}_RPM_LIMIT`, defaults.rpm),
    rpd: envPositiveInt(`SHANKARGPT_${upper}_RPD_LIMIT`, defaults.rpd),
    maxConcurrent: envPositiveInt(
      `SHANKARGPT_${upper}_MAX_CONCURRENT`,
      defaults.maxConcurrent
    ),
    ...(defaults.tpm !== undefined
      ? { tpm: envPositiveInt(`SHANKARGPT_${upper}_TPM_LIMIT`, defaults.tpm) }
      : {}),
    ...(defaults.tpd !== undefined
      ? { tpd: envPositiveInt(`SHANKARGPT_${upper}_TPD_LIMIT`, defaults.tpd) }
      : {}),
  };
}

export function verifyProviderAccountFreeTier(provider: ProviderId): boolean {
  // Optional explicit operator tier assertions fail closed if set to a paid tier.
  switch (provider) {
    case "gemini": {
      const tier = trimEnv("GEMINI_ACCOUNT_TIER").toLowerCase();
      return !tier || tier === "free";
    }
    case "groq": {
      const tier = trimEnv("GROQ_ACCOUNT_TIER").toLowerCase();
      return !tier || tier === "free";
    }
    case "openrouter": {
      const tier = trimEnv("OPENROUTER_ACCOUNT_TIER").toLowerCase();
      return !tier || tier === "free";
    }
    case "nvidia":
      return false;
  }
}

// Legacy export retained for any internal references.
export const aiConfig = {
  get baseURL() {
    return getProviderBaseUrl("nvidia");
  },
};
