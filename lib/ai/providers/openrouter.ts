import {
  getProviderApiKey,
  getProviderBaseUrl,
  isProviderEnabled,
} from "../config.ts";
import { mapThinkingEffortParams } from "../model-registry.ts";
import type { ProviderAdapter, ProviderRequestPayload } from "./types.ts";

export const openrouterProvider: ProviderAdapter = {
  id: "openrouter",
  label: "OpenRouter",

  isEnabled() {
    return isProviderEnabled("openrouter");
  },

  hasApiKey() {
    return Boolean(getProviderApiKey("openrouter"));
  },

  getBaseUrl() {
    return getProviderBaseUrl("openrouter");
  },

  async sendChatStream(request: ProviderRequestPayload): Promise<Response> {
    const apiKey = getProviderApiKey("openrouter");
    if (!apiKey) {
      throw new Error("Missing OPENROUTER_API_KEY");
    }

    // Defense-in-depth inside adapter: never strip `:free`, never allow
    // dynamic openrouter/free or non-:free endpoints here.
    if (
      !request.model.id.endsWith(":free") ||
      request.model.id === "openrouter/free" ||
      request.model.id === "openrouter/auto"
    ) {
      throw new Error("Refusing non-free OpenRouter model ID");
    }

    const clampedMaxTokens = Math.min(
      Math.max(1, Math.floor(request.maxTokens)),
      request.model.maxOutputTokens
    );

    const thinkingParams = mapThinkingEffortParams(
      request.model,
      request.thinkingEffort
    );

    const body: Record<string, unknown> = {
      model: request.model.id,
      messages: request.messages,
      temperature: 0.6,
      max_tokens: clampedMaxTokens,
      stream: true,
      // Explicitly forbid paid provider fallbacks or plugins.
      provider: { allow_fallbacks: false },
      ...thinkingParams,
    };

    return fetch(`${this.getBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "X-Title": "ShankarGPT",
      },
      body: JSON.stringify(body),
      signal: request.signal,
      cache: "no-store",
    });
  },
};
