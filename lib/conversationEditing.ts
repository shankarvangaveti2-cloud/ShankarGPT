import type { Message } from "@/types/chat";

export type EditUserMessageResult = {
  messages: Message[];
  edited: boolean;
  staleResponses: number;
};

/**
 * Update a user message in place and mark later assistant responses as stale.
 * No generation is started here; the caller decides whether to persist or regenerate.
 */
export function editUserMessage(
  messages: readonly Message[],
  userId: string,
  content: string
): EditUserMessageResult {
  const index = messages.findIndex(message => message.id === userId);
  if (index < 0 || messages[index].role !== "user") {
    return { messages: [...messages], edited: false, staleResponses: 0 };
  }

  // Saving unchanged text should not invalidate otherwise valid responses.
  if (messages[index].content === content) {
    return { messages: [...messages], edited: true, staleResponses: 0 };
  }

  let staleResponses = 0;
  const updated = messages.map((message, messageIndex) => {
    if (messageIndex === index) {
      // Keep the original ID and timestamp; only the user's content changes.
      return { ...message, content, needsRegeneration: undefined };
    }
    if (messageIndex > index && message.role === "assistant") {
      staleResponses += 1;
      return { ...message, needsRegeneration: true };
    }
    return message;
  });

  return { messages: updated, edited: true, staleResponses };
}

export function firstRegenerationIndex(messages: readonly Message[]): number {
  return messages.findIndex(
    message => message.role === "assistant" && message.needsRegeneration
  );
}

/**
 * Return the context which is safe to use for a new response. Later turns are
 * removed only when the user explicitly regenerates from a stale response.
 */
export function withoutStaleResponses(messages: readonly Message[]): Message[] {
  const index = firstRegenerationIndex(messages);
  return index < 0 ? [...messages] : messages.slice(0, index);
}
