import {
  getProviderApiKey,
  getProviderBaseUrl,
  isProviderEnabled,
} from "../config.ts";
import { mapThinkingEffortParams } from "../model-registry.ts";
import type { ProviderAdapter, ProviderRequestPayload } from "./types.ts";

/**
 * Preserved optional backup adapter for NVIDIA Inference API.
 * Disabled by default (ENABLE_NVIDIA_BACKUP=false) and blocked while
 * SHANKARGPT_ZERO_COST_MODE=true because NVIDIA NIM free credits are trial-based.
 */
export const nvidiaProvider: ProviderAdapter = {
  id: "nvidia",
  label: "NVIDIA Backup",

  isEnabled() {
    return isProviderEnabled("nvidia");
  },

  hasApiKey() {
    return Boolean(getProviderApiKey("nvidia"));
  },

  getBaseUrl() {
    return getProviderBaseUrl("nvidia");
  },

  async sendChatStream(request: ProviderRequestPayload): Promise<Response> {
    if (!this.isEnabled()) {
      throw new Error("NVIDIA backup provider is disabled");
    }
    const apiKey = getProviderApiKey("nvidia");
    if (!apiKey) {
      throw new Error("Missing NVIDIA_API_KEY");
    }

    const clampedMaxTokens = Math.min(
      Math.max(1, Math.floor(request.maxTokens)),
      request.model.maxOutputTokens
    );

    const legacyParams = mapThinkingEffortParams(
      request.model,
      request.thinkingEffort
    );

    const body: Record<string, unknown> = {
      model: request.model.id,
      messages: request.messages,
      temperature: 0.6,
      max_tokens: clampedMaxTokens,
      stream: true,
      ...legacyParams,
    };

    return fetch(`${this.getBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal: request.signal,
      cache: "no-store",
    });
  },
};
