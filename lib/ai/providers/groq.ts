import {
  getProviderApiKey,
  getProviderBaseUrl,
  isProviderEnabled,
} from "../config.ts";
import { mapThinkingEffortParams } from "../model-registry.ts";
import type { ProviderAdapter, ProviderRequestPayload } from "./types.ts";

export const groqProvider: ProviderAdapter = {
  id: "groq",
  label: "Groq",

  isEnabled() {
    return isProviderEnabled("groq");
  },

  hasApiKey() {
    return Boolean(getProviderApiKey("groq"));
  },

  getBaseUrl() {
    return getProviderBaseUrl("groq");
  },

  async sendChatStream(request: ProviderRequestPayload): Promise<Response> {
    const apiKey = getProviderApiKey("groq");
    if (!apiKey) {
      throw new Error("Missing GROQ_API_KEY");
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
      top_p: 0.95,
      max_completion_tokens: clampedMaxTokens,
      stream: true,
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
