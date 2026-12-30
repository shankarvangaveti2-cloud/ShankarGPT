import {
  getProviderApiKey,
  getProviderBaseUrl,
  isProviderEnabled,
} from "../config.ts";
import { mapThinkingEffortParams } from "../model-registry.ts";
import type { ProviderAdapter, ProviderRequestPayload } from "./types.ts";

export const geminiProvider: ProviderAdapter = {
  id: "gemini",
  label: "Google AI Studio",

  isEnabled() {
    return isProviderEnabled("gemini");
  },

  hasApiKey() {
    return Boolean(getProviderApiKey("gemini"));
  },

  getBaseUrl() {
    return getProviderBaseUrl("gemini");
  },

  async sendChatStream(request: ProviderRequestPayload): Promise<Response> {
    const apiKey = getProviderApiKey("gemini");
    if (!apiKey) {
      throw new Error("Missing GEMINI_API_KEY");
    }

    const clampedMaxTokens = Math.min(
      Math.max(1, Math.floor(request.maxTokens)),
      request.model.maxOutputTokens
    );

    const thinkingParams = mapThinkingEffortParams(
      request.model,
      request.thinkingEffort
    );

    // Use Google AI Studio's OpenAI-compatible SSE endpoint with zero paid
    // grounding tools enabled and default Gemini 3/4 sampling parameters.
    const body: Record<string, unknown> = {
      model: request.model.id,
      messages: request.messages,
      max_tokens: clampedMaxTokens,
      stream: true,
      stream_options: { include_usage: true },
      ...thinkingParams,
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
