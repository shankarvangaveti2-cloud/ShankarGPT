import type { Conversation, Folder } from "@/types/chat";

/** Convert a single conversation into readable, portable Markdown. */
export function conversationToMarkdown(conversation: Conversation): string {
  const created = Number.isFinite(conversation.createdAt)
    ? new Date(conversation.createdAt).toLocaleString()
    : "Unknown";
  const lines: string[] = [
    `# ${conversation.title}`,
    "",
    `*Exported from ShankarGPT · Created: ${created}*`,
    "",
    "---",
    "",
  ];

  for (const message of conversation.messages) {
    const label = message.role === "user" ? "You" : "ShankarGPT";
    lines.push(`### ${label}`);
    lines.push("");
    lines.push(message.content || "");
    lines.push("");
  }

  return lines.join("\n");
}

/** Produce a safe filename slug from a conversation title. */
export function slugifyFilename(title: string, fallback = "conversation"): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

/** Format a byte count into a human-friendly size string. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Calculate local dataset statistics for Settings display. */
export function computeStorageStats(
  conversations: readonly Conversation[],
  folders: readonly Folder[]
) {
  let messages = 0;
  let archived = 0;
  let pinned = 0;

  for (const conversation of conversations) {
    messages += conversation.messages.length;
    if (conversation.archived) archived += 1;
    if (conversation.pinned && !conversation.archived) pinned += 1;
  }

  let approxBytes = 0;
  try {
    approxBytes = new TextEncoder().encode(
      JSON.stringify({ conversations, folders })
    ).byteLength;
  } catch {
    approxBytes = 0;
  }

  return {
    conversations: conversations.length,
    active: conversations.length - archived,
    archived,
    pinned,
    folders: folders.length,
    messages,
    approxBytes,
  };
}
