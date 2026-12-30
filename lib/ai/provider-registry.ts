import { geminiProvider } from "./providers/gemini.ts";
import { groqProvider } from "./providers/groq.ts";
import { nvidiaProvider } from "./providers/nvidia.ts";
import { openrouterProvider } from "./providers/openrouter.ts";
import type { ProviderAdapter, ProviderId } from "./providers/types.ts";

const PROVIDER_ADAPTERS: Record<ProviderId, ProviderAdapter> = {
  gemini: geminiProvider,
  groq: groqProvider,
  openrouter: openrouterProvider,
  nvidia: nvidiaProvider,
};

export function getProviderAdapter(provider: ProviderId): ProviderAdapter {
  return PROVIDER_ADAPTERS[provider];
}

export function listProviderAdapters(): ProviderAdapter[] {
  return Object.values(PROVIDER_ADAPTERS);
}

/**
 * Safe, non-secret status summary for /api/health and operational checks.
 * Never exposes API key values or lengths.
 */
export function getProviderReadinessSummary(): Record<
  ProviderId,
  { enabled: boolean; configured: boolean; ready: boolean }
> {
  return {
    gemini: {
      enabled: geminiProvider.isEnabled(),
      configured: geminiProvider.hasApiKey(),
      ready: geminiProvider.isEnabled() && geminiProvider.hasApiKey(),
    },
    groq: {
      enabled: groqProvider.isEnabled(),
      configured: groqProvider.hasApiKey(),
      ready: groqProvider.isEnabled() && groqProvider.hasApiKey(),
    },
    openrouter: {
      enabled: openrouterProvider.isEnabled(),
      configured: openrouterProvider.hasApiKey(),
      ready: openrouterProvider.isEnabled() && openrouterProvider.hasApiKey(),
    },
    nvidia: {
      enabled: nvidiaProvider.isEnabled(),
      configured: nvidiaProvider.hasApiKey(),
      ready: nvidiaProvider.isEnabled() && nvidiaProvider.hasApiKey(),
    },
  };
}
