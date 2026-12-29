import type { Message } from "@/types/chat";

// Kept in lockstep with lib/security/validation.ts (verified in tests/unit.test.mjs)
// so this module runs directly in both Next.js and Node's strip-types runner.
export const HISTORY_MAX_MESSAGES = 40;
export const HISTORY_MAX_MESSAGE_CHARS = 30_000;
export const HISTORY_MAX_TOTAL_CHARS = 120_000;
export const HISTORY_TOKEN_BUDGET = 16_000;

export type ApiChatMessage = {
  role: Message["role"];
  content: string;
};

/** Rough chars-per-token heuristic; deliberately conservative. */
export const estimateMessageTokens = (m: Pick<Message, "content">) =>
  Math.ceil(m.content.length / 4) + 4;

/**
 * Clamp a single message's length while preserving the start and end
 * context if a stored legacy message exceeds the server's per-message cap.
 */
function clampMessageContent(content: string): string {
  if (content.length <= HISTORY_MAX_MESSAGE_CHARS) return content;
  const marker = "\n\n[…truncated…]\n\n";
  const keepHead = Math.floor((HISTORY_MAX_MESSAGE_CHARS - marker.length) * 0.65);
  const keepTail = HISTORY_MAX_MESSAGE_CHARS - marker.length - keepHead;
  return `${content.slice(0, keepHead)}${marker}${content.slice(-keepTail)}`;
}

/**
 * Merge adjacent turns with the same role (e.g. if an empty/stopped
 * assistant message was filtered out) so strict alternating-role
 * endpoints never reject the request.
 */
function collapseAdjacentRoles(messages: ApiChatMessage[]): ApiChatMessage[] {
  const collapsed: ApiChatMessage[] = [];
  for (const message of messages) {
    const prev = collapsed[collapsed.length - 1];
    if (prev && prev.role === message.role) {
      const merged = `${prev.content}\n\n${message.content}`;
      prev.content = clampMessageContent(merged);
    } else {
      collapsed.push({ role: message.role, content: message.content });
    }
  }
  return collapsed;
}

/**
 * Build a budgeted conversation history window that ALWAYS satisfies the
 * backend limits (message count, per-message chars, total chars, and
 * token budget). Preserves the opening exchange when room remains.
 */
export function buildApiHistory(
  messages: readonly Pick<Message, "role" | "content">[],
  options?: {
    tokenBudget?: number;
    maxMessages?: number;
    maxTotalChars?: number;
  }
): ApiChatMessage[] {
  const tokenBudget = options?.tokenBudget ?? HISTORY_TOKEN_BUDGET;
  const maxMessages = options?.maxMessages ?? HISTORY_MAX_MESSAGES;
  const maxTotalChars = options?.maxTotalChars ?? HISTORY_MAX_TOTAL_CHARS;

  const usable = collapseAdjacentRoles(
    messages
      .filter(m => m.content.trim().length > 0)
      .map(m => ({
        role: m.role,
        content: clampMessageContent(m.content),
      }))
  );

  if (usable.length === 0) return [];

  const recent: ApiChatMessage[] = [];
  let usedTokens = 0;
  let usedChars = 0;

  for (let i = usable.length - 1; i >= 0; i--) {
    const item = usable[i];
    const tokens = estimateMessageTokens(item);
    const chars = item.content.length;
    const exceedsBudget =
      recent.length >= maxMessages ||
      usedTokens + tokens > tokenBudget ||
      usedChars + chars > maxTotalChars;
    if (recent.length > 0 && exceedsBudget) break;
    recent.unshift(item);
    usedTokens += tokens;
    usedChars += chars;
  }

  // Drop leading assistant turns (they depend on their dropped user turn
  // and strict alternating endpoints require starting with "user").
  while (recent.length > 1 && recent[0].role !== "user") {
    const removed = recent.shift()!;
    usedTokens -= estimateMessageTokens(removed);
    usedChars -= removed.content.length;
  }

  // Preserve the opening exchange (task/context-setting turns) when it
  // fits cleanly inside ALL budgets alongside the recent window.
  const first = usable[0];
  const second = usable[1];
  const firstIncluded = recent[0] && usable.indexOf(recent[0]) === 0;
  const hasOpeningMatch =
    first &&
    !firstIncluded &&
    recent.length + 1 <= maxMessages &&
    usedTokens + estimateMessageTokens(first) <= tokenBudget &&
    usedChars + first.content.length <= maxTotalChars &&
    // Only prepend if it won't create two consecutive user turns without
    // room for the paired assistant turn.
    !(first.role === "user" && recent[0]?.role === "user" && (!second || second.role !== "assistant"));

  if (hasOpeningMatch && first) {
    if (
      second &&
      second.role === "assistant" &&
      recent.length + 2 <= maxMessages &&
      usedTokens + estimateMessageTokens(first) + estimateMessageTokens(second) <= tokenBudget &&
      usedChars + first.content.length + second.content.length <= maxTotalChars
    ) {
      recent.unshift(first, second);
    } else if (recent[0]?.role !== first.role) {
      recent.unshift(first);
    }
  }

  return collapseAdjacentRoles(recent).slice(-maxMessages);
}
