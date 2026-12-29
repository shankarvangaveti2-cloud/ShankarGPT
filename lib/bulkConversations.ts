import type { Conversation } from "@/types/chat";

export type BulkConversationAction =
  | "move"
  | "archive"
  | "restore"
  | "pin"
  | "unpin"
  | "delete";

export type BulkMetadataAction = Exclude<BulkConversationAction, "delete">;

export type BulkConversationUpdate = Partial<
  Pick<Conversation, "folderId" | "archived" | "pinned" | "updatedAt">
>;

export type BulkUpdateOptions = {
  folderId?: string | null;
  updatedAt?: number;
};

/** Toggle one ID without mutating the selection owned by React state. */
export function toggleConversationSelection(
  selected: ReadonlySet<string>,
  id: string
): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Select exactly the supplied visible IDs, never the rest of the dataset. */
export function selectVisibleConversations(
  visibleIds: readonly string[]
): Set<string> {
  return new Set(visibleIds);
}

/** Remove IDs that are no longer visible or no longer exist. */
export function pruneConversationSelection(
  selected: ReadonlySet<string>,
  visibleIds: readonly string[]
): Set<string> {
  const visible = new Set(visibleIds);
  return new Set([...selected].filter(id => visible.has(id)));
}

/**
 * Return only the metadata changed by a bulk action. Messages and all other
 * conversation fields are deliberately left out so a streaming response can
 * continue updating them independently.
 */
export function getBulkConversationUpdate(
  conversation: Conversation,
  action: BulkMetadataAction,
  options: BulkUpdateOptions = {}
): BulkConversationUpdate {
  const updatedAt = options.updatedAt ?? conversation.updatedAt;

  switch (action) {
    case "move":
      return { folderId: options.folderId ?? null };
    case "archive":
      return { archived: true };
    case "restore":
      return {
        archived: false,
        ...(options.folderId !== undefined
          ? { folderId: options.folderId }
          : {}),
      };
    case "pin":
      return { pinned: true, updatedAt };
    case "unpin":
      return { pinned: false, updatedAt };
  }
}

/** Apply a metadata update without replacing the conversation's messages. */
export function applyBulkConversationUpdate(
  conversation: Conversation,
  action: BulkMetadataAction,
  options: BulkUpdateOptions = {}
): Conversation {
  return {
    ...conversation,
    ...getBulkConversationUpdate(conversation, action, options),
  };
}
