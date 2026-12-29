import type { Conversation } from "@/types/chat";

export type SearchScope = "all" | "user" | "assistant";
export type QuickFilter = "all" | "pinned";

export type MatchSnippet = {
  role: "user" | "assistant";
  before: string;
  match: string;
  after: string;
};

/**
 * Filter conversations by quick filter ("all" | "pinned") and search query
 * across titles and optionally scoped message roles.
 */
export function filterBySearchAndScope(
  conversations: readonly Conversation[],
  query: string,
  options?: {
    scope?: SearchScope;
    quickFilter?: QuickFilter;
  }
): Conversation[] {
  const scope = options?.scope ?? "all";
  const quickFilter = options?.quickFilter ?? "all";
  const q = query.trim().toLowerCase();

  let list: readonly Conversation[] = conversations;
  if (quickFilter === "pinned") {
    list = list.filter(c => Boolean(c.pinned));
  }
  if (!q) return [...list];

  return list.filter(c => {
    if (scope === "all" && c.title.toLowerCase().includes(q)) return true;
    return c.messages.some(m => {
      if (scope !== "all" && m.role !== scope) return false;
      return m.content.toLowerCase().includes(q);
    });
  });
}

/**
 * Split a string into matched and unmatched segments for safe React highlighting
 * (no dangerouslySetInnerHTML).
 */
export function splitHighlightParts(
  text: string,
  query: string
): { text: string; matched: boolean }[] {
  const trimmed = query.trim();
  if (!trimmed) return [{ text, matched: false }];

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const parts: { text: string; matched: boolean }[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const idx = lowerText.indexOf(lowerQuery, cursor);
    if (idx === -1) {
      parts.push({ text: text.slice(cursor), matched: false });
      break;
    }
    if (idx > cursor) {
      parts.push({ text: text.slice(cursor, idx), matched: false });
    }
    parts.push({
      text: text.slice(idx, idx + trimmed.length),
      matched: true,
    });
    cursor = idx + trimmed.length;
  }

  return parts.length > 0 ? parts : [{ text, matched: false }];
}

/**
 * Return a short snippet from the first matching message body so users can see
 * why a conversation appeared in search results.
 */
export function findMatchSnippet(
  conversation: Conversation,
  query: string,
  scope: SearchScope = "all"
): MatchSnippet | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const lowerQuery = trimmed.toLowerCase();

  for (const message of conversation.messages) {
    if (scope !== "all" && message.role !== scope) continue;
    const normalized = message.content.replace(/\s+/g, " ").trim();
    const idx = normalized.toLowerCase().indexOf(lowerQuery);
    if (idx === -1) continue;

    const radius = 26;
    const start = Math.max(0, idx - radius);
    const end = Math.min(normalized.length, idx + trimmed.length + radius);
    const before = `${start > 0 ? "…" : ""}${normalized.slice(start, idx)}`;
    const match = normalized.slice(idx, idx + trimmed.length);
    const after = `${normalized.slice(idx + trimmed.length, end)}${end < normalized.length ? "…" : ""}`;

    return { role: message.role, before, match, after };
  }

  return null;
}
