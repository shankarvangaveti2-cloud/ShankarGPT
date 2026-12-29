"use client";

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Components } from "react-markdown";
import {
  AlertTriangle, Archive, ArchiveRestore, ArrowDown, ArrowUp, BookOpen,
  Check, ChevronDown, ChevronLeft, Compass, Copy, Download, FileText,
  Folder as FolderIcon, FolderInput, FolderOpen, FolderPlus, Hammer,
  ListChecks, Menu, MessageSquarePlus, Monitor, Moon, MoreHorizontal,
  Pencil, Pin, PinOff, Play, Plus, RotateCw, Search, Settings2, Shield,
  SlidersHorizontal, Sparkles, Square, Sun, Trash2, Upload, X, Zap
} from "lucide-react";
import PlasmaCore from "@/components/PlasmaCore";
import type { PlasmaCoreState } from "@/components/PlasmaCore";
import InlineEditForm from "@/components/InlineEditForm";
import CodeBlock from "@/components/CodeBlock";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Conversation, Message, Folder } from "@/types/chat";
import {
  deleteConversation, deleteFolder, filterConversationsByFolder,
  getConversations, getFolderNameError, getFolders,
  normalizeFolderName, normalizeFolderReferences, saveConversation,
  saveFolder, replaceDatabase, clearDatabase, saveConversationsBatch,
  deleteConversationsBatch, validateImportData
} from "@/lib/storage";
import type { FolderView } from "@/lib/storage";
import {
  generateConversationTitle,
  MAX_CONVERSATION_TITLE_LENGTH,
  limitConversationTitle,
  normalizeConversationTitle,
} from "@/lib/titles";
import {
  editUserMessage,
  firstRegenerationIndex,
  withoutStaleResponses,
} from "@/lib/conversationEditing";
import {
  getBulkConversationUpdate,
  pruneConversationSelection,
  selectVisibleConversations,
  toggleConversationSelection,
} from "@/lib/bulkConversations";
import type {
  BulkConversationAction,
  BulkConversationUpdate,
} from "@/lib/bulkConversations";
import { buildApiHistory } from "@/lib/history";
import { MAX_MESSAGE_CHARS } from "@/lib/security/validation";
import {
  filterBySearchAndScope,
  findMatchSnippet,
  splitHighlightParts,
} from "@/lib/search";
import type { QuickFilter, SearchScope } from "@/lib/search";
import {
  computeStorageStats,
  conversationToMarkdown,
  formatBytes,
  slugifyFilename,
} from "@/lib/export";

// "auto" is the default for new users: the server routes each request
// to a category deterministically (lib/ai/models.ts (Auto routing section)). A saved manual
// preference always wins over this default.
const MODEL_OPTIONS = [
  { value: "auto", label: "Shankar Auto", shortLabel: "Auto", description: "ShankarGPT picks the best mode for each request" },
  { value: "reasoning", label: "Shankar Reasoning", shortLabel: "Reasoning", description: "Deep thinking and complex problem-solving" },
  { value: "coding", label: "Shankar Coding", shortLabel: "Coding", description: "Programming, debugging and algorithms" },
  { value: "general", label: "Shankar General", shortLabel: "General", description: "Everyday conversations, learning and writing" },
  { value: "fast", label: "Shankar Fast", shortLabel: "Fast", description: "Quick answers and low-latency tasks" },
] as const;

type ChatMode = (typeof MODEL_OPTIONS)[number]["value"];
type ThemePreference = "dark" | "light" | "system";
type ResolvedTheme = "dark" | "light";
type SettingsTab = "appearance" | "ai" | "data" | "privacy";
type FolderDialogState =
  | { mode: "create" }
  | { mode: "rename"; folder: Folder }
  | null;
type BulkDialogState = { mode: "move" | "delete" } | null;
type PendingImport = {
  fileName: string;
  rawData: unknown;
  conversations: number;
  folders: number;
  messages: number;
};

const isChatMode = (value: string | null): value is ChatMode =>
  MODEL_OPTIONS.some(option => option.value === value);

const isThemePreference = (value: string | null): value is ThemePreference =>
  value === "dark" || value === "light" || value === "system";

const resolveSystemTheme = (): ResolvedTheme =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";

const uid = () => crypto.randomUUID();
const now = () => Date.now();

const SEND_ON_ENTER_KEY = "shankargpt-send-on-enter";
const CHAR_WARN_THRESHOLD = 24_000;

// Single ordering rule (mirrors lib/storage.ts): pinned first, then
// most recently updated.
const compareConversations = (a: Conversation, b: Conversation) =>
  Number(b.pinned ?? false) - Number(a.pinned ?? false) ||
  b.updatedAt - a.updatedAt;

const canUseAutomaticTitle = (conversation: Conversation) =>
  // Records created before title provenance cannot be trusted to distinguish
  // an old generated title from a manually chosen one. Preserve those titles.
  conversation.titleSource === "auto";

const formatConversationDate = (timestamp?: number) => {
  if (!Number.isFinite(timestamp)) return "Date unavailable";
  return new Date(timestamp as number).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
};

const formatMessageTime = (timestamp?: number) => {
  if (!Number.isFinite(timestamp)) return "";
  return new Date(timestamp as number).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit"
  });
};

// Clipboard write with legacy fallback. Returns false only when the
// browser blocked every path (the caller surfaces a notice).
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    let succeeded = false;
    try {
      succeeded = document.execCommand("copy");
    } catch {
      succeeded = false;
    }
    textarea.remove();
    return succeeded;
  }
}

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Safely render highlighted search matches using plain JSX (no raw HTML).
function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  const parts = splitHighlightParts(text, query);
  return (
    <>
      {parts.map((part, index) =>
        part.matched ? (
          <mark key={index} className="search-mark">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        )
      )}
    </>
  );
}

const REMARK_PLUGINS = [remarkGfm];

// Module-scoped ReactMarkdown component map so streaming flushes do not
// recreate component identities on every render.
const MARKDOWN_COMPONENTS: Components = {
  pre: ({ children }) => (
    <CodeBlock onCopyText={copyTextToClipboard}>{children}</CodeBlock>
  ),
  a: ({ href, children, ...props }) => {
    const isExternal =
      typeof href === "string" && /^https?:\/\//i.test(href);
    return (
      <a
        href={href}
        {...(isExternal
          ? { target: "_blank", rel: "noopener noreferrer" }
          : {})}
        {...props}
      >
        {children}
      </a>
    );
  },
  table: ({ children, ...props }) => (
    <div className="table-wrap" tabIndex={0}>
      <table {...props}>{children}</table>
    </div>
  ),
};

const isStoppedMessage = (m: Message) =>
  m.role === "assistant" &&
  m.status !== "streaming" &&
  m.status !== "error" &&
  m.content === "Generation stopped.";

// One rendered message. Memoized: during streaming only the target
// assistant message gets a new object identity per flush, so all
// history rows skip re-rendering (and their Markdown re-parsing)
// while a response streams in.
const MessageArticle = memo(function MessageArticle({
  m,
  isCopied,
  onCopy,
  onEditUser,
  onRegenerate,
  onContinue,
  isLastAssistant,
  readOnly,
}: {
  m: Message;
  isCopied: boolean;
  onCopy: (id: string, content: string) => void;
  onEditUser: (id: string, content: string) => Promise<boolean>;
  onRegenerate: (id: string) => void;
  onContinue: () => void;
  isLastAssistant: boolean;
  readOnly: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const timeLabel = formatMessageTime(m.createdAt);
  const isError = m.role === "assistant" && m.status === "error";
  const stopped = isStoppedMessage(m);
  const canContinue =
    !readOnly &&
    isLastAssistant &&
    m.role === "assistant" &&
    m.status !== "streaming" &&
    !isError &&
    !m.needsRegeneration &&
    Boolean(m.content) &&
    !stopped;

  return (
    <article
      className={`message ${m.role} ${m.needsRegeneration ? "needs-regeneration" : ""} ${isError ? "is-error" : ""} ${stopped ? "is-stopped" : ""}`}
      aria-label={m.role === "user" ? "Your message" : "ShankarGPT response"}
      key={m.id}
    >
      <div className="message-avatar" aria-hidden="true">
        {m.role === "user" ? "Y" : "S"}
      </div>

      <div className="message-body">
        <div className="message-meta">
          <span>{m.role === "user" ? "YOU" : "ShankarGPT"}</span>

          {timeLabel && (
            <time
              className="message-time"
              dateTime={new Date(m.createdAt).toISOString()}
              suppressHydrationWarning
            >
              {timeLabel}
            </time>
          )}

          {m.status === "streaming" && (
            <span className="streaming-label" role="status" aria-live="polite">
              <i aria-hidden="true" /> {m.content ? "RESPONDING" : "THINKING"}
            </span>
          )}

          {isError && (
            <span className="error-badge">
              <AlertTriangle size={11} aria-hidden="true" /> Error
            </span>
          )}

          {stopped && (
            <span className="stopped-badge">Stopped</span>
          )}
        </div>

        {m.role === "assistant" && m.needsRegeneration && (
          <div className="regeneration-notice" role="status">
            <RotateCw size={13} aria-hidden="true" />
            <span>Needs regeneration — based on an earlier message.</span>
            {!readOnly && (
              <button
                type="button"
                className="regeneration-cta"
                onClick={() => onRegenerate(m.id)}
              >
                Regenerate now
              </button>
            )}
          </div>
        )}

        {m.role === "user" && editing && !readOnly ? (
          <InlineEditForm
            initialValue={m.content}
            multiline
            label="Edit message"
            saveLabel="Save edit"
            cancelLabel="Cancel edit"
            onSave={content => onEditUser(m.id, content)}
            onClose={() => setEditing(false)}
          />
        ) : (
          <>
            <div className={`markdown ${isError ? "markdown-error" : ""}`}>
              {isError ? (
                <div className="message-error-box" role="alert">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <div className="message-error-content">
                    <ReactMarkdown
                      remarkPlugins={REMARK_PLUGINS}
                      components={MARKDOWN_COMPONENTS}
                    >
                      {m.content || ""}
                    </ReactMarkdown>
                  </div>
                </div>
              ) : (
                <ReactMarkdown
                  remarkPlugins={REMARK_PLUGINS}
                  components={MARKDOWN_COMPONENTS}
                >
                  {m.content || ""}
                </ReactMarkdown>
              )}

              {m.status === "streaming" && !m.content && (
                <div className="thinking-state" role="status" aria-live="polite">
                  <span className="typing-indicator" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="waiting-note">
                    Waiting for the first content…
                  </span>
                </div>
              )}
            </div>

            {!readOnly && m.role === "user" && (
              <div className="message-actions">
                <button
                  type="button"
                  title="Copy message"
                  onClick={() => onCopy(m.id, m.content)}
                >
                  {isCopied ? <Check size={13} /> : <Copy size={13} />}
                  {isCopied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  title="Edit message"
                  onClick={() => setEditing(true)}
                >
                  <Pencil size={13} /> Edit
                </button>
              </div>
            )}

            {m.role === "assistant" && m.content && (
              <div className="message-actions">
                <button
                  type="button"
                  aria-label={isCopied ? "Response copied" : "Copy response"}
                  onClick={() => onCopy(m.id, m.content)}
                >
                  {isCopied
                    ? <Check size={13} />
                    : <Copy size={13} />}
                  {isCopied ? "Copied" : "Copy"}
                </button>

                {!readOnly && m.status !== "streaming" && (
                  <button
                    type="button"
                    className={isError ? "action-retry" : undefined}
                    title={m.needsRegeneration ? "Regenerate this response and later turns" : isError ? "Retry this response" : "Regenerate response"}
                    onClick={() => onRegenerate(m.id)}
                  >
                    <RotateCw size={13} />
                    {isError ? "Retry" : "Regenerate"}
                  </button>
                )}

                {canContinue && (
                  <button
                    type="button"
                    title="Continue generating from where this response ended"
                    onClick={onContinue}
                  >
                    <Play size={12} />
                    Continue
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
});

export default function Home() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("appearance");
  const [themePref, setThemePref] = useState<ThemePreference>("dark");
  const [theme, setTheme] = useState<ResolvedTheme>("dark");
  const [sendOnEnter, setSendOnEnter] = useState(true);
  const [model, setModel] = useState<ChatMode>("auto");
  // In-flight generation is tracked per conversation, not globally: a
  // stream running in one conversation must not block sending in another.
  const [streamingIds, setStreamingIds] =
    useState<ReadonlySet<string>>(new Set());
  // The composer is only "busy" (shows Stop instead of Send) while the
  // conversation currently on screen is generating. In a new or idle
  // conversation it is immediately usable, even if another conversation
  // is still streaming in the background.
  const busy = activeId !== null && streamingIds.has(activeId);
  const [notice, setNotice] = useState("");
  const [serviceBannerDismissed, setServiceBannerDismissed] = useState(false);
  // Composer focus drives the Plasma Core "listening" state.
  const [inputFocused, setInputFocused] = useState(false);
  const [apiConfigured, setApiConfigured] = useState<boolean | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [activeFolder, setActiveFolder] = useState<FolderView>("all");
  const [showArchived, setShowArchived] = useState(false);
  const [archivedQuery, setArchivedQuery] = useState("");
  const [folderDialog, setFolderDialog] = useState<FolderDialogState>(null);
  const [folderDraft, setFolderDraft] = useState("");
  const [folderError, setFolderError] = useState("");
  const [folderSaving, setFolderSaving] = useState(false);
  const [moveDialogId, setMoveDialogId] = useState<string | null>(null);
  const [moveFolderId, setMoveFolderId] = useState("");
  const [confirmFolderDelete, setConfirmFolderDelete] =
    useState<Folder | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  // Conversation actions menu / inline rename / delete confirmation.
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [headerRenaming, setHeaderRenaming] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] =
    useState<Conversation | "all" | null>(null);
  const [confirmArchivedDelete, setConfirmArchivedDelete] =
    useState<Conversation | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [toast, setToast] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set()
  );
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDialog, setBulkDialog] = useState<BulkDialogState>(null);
  const [bulkFolderId, setBulkFolderId] = useState("");

  // One AbortController per in-flight conversation (keyed by conversation
  // id), so stopping or finishing one request can never cancel or clear
  // the bookkeeping of another conversation's request.
  const controllersRef = useRef(new Map<string, AbortController>());
  // Monotonic per-conversation request sequence. Bumped for every new
  // request (and when a conversation is deleted or data is replaced) so
  // callbacks from a superseded request can tell they are stale and must
  // not write their snapshot over newer state or IndexedDB.
  const requestSeqRef = useRef(new Map<string, number>());
  // Synchronous mirror of streamingIds. send() guards on this ref rather
  // than on React state, so rapid repeat sends cannot slip past a stale
  // closure before the next render.
  const streamingRef = useRef(new Set<string>());
  // Latest rendered conversations, used when persisting a finished stream
  // so fields changed in the UI meanwhile (rename, pin) are not clobbered
  // by the snapshot captured when the request started.
  const conversationsRef = useRef<Conversation[]>([]);
  // Synchronous mirror of activeId so stable edit/regenerate callbacks
  // can find the live conversation without depending on render state.
  const activeIdRef = useRef<string | null>(null);
  const modelRef = useRef<ChatMode>("auto");
  const bottomRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  // Auto-scroll only while the user is (near) the bottom; scrolling up
  // to read history during generation must not be fought by the chat.
  const stickToBottomRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Serializes IndexedDB writes per conversation so concurrent
  // persist() calls (e.g. a rename landing while a stream settles)
  // cannot complete out of order and overwrite newer state.
  const persistQueueRef = useRef(new Map<string, Promise<unknown>>());
  const menuTriggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const confirmDeleteRef = useRef<Conversation | "all" | null>(null);
  const confirmArchivedDeleteRef = useRef<Conversation | null>(null);
  const confirmFolderDeleteRef = useRef<Folder | null>(null);
  const folderDialogRef = useRef<FolderDialogState>(null);
  const moveDialogRef = useRef<string | null>(null);
  const openMenuIdRef = useRef<string | null>(null);
  const folderDialogId = useId();
  const folderSavingRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedIdsRef = useRef<ReadonlySet<string>>(new Set());
  const selectionModeRef = useRef(false);
  const bulkBusyRef = useRef(false);
  const bulkDialogRef = useRef<BulkDialogState>(null);

  const pendingImportRef = useRef<PendingImport | null>(null);
  const importBusyRef = useRef(false);
  const headerMenuOpenRef = useRef(false);
  const themeInitializedRef = useRef(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  const active = conversations.find(c => c.id === activeId) || null;
  const activeArchived = Boolean(active?.archived);
  const movingConversation = moveDialogId
    ? conversations.find(c => c.id === moveDialogId) ?? null
    : null;

  // Plasma Core state, derived only from real events (never faked):
  // error notice/last failed response -> error; in-flight request with
  // no visible content yet -> thinking; content streaming -> generating;
  // composer focused -> listening; otherwise idle.
  const lastAssistant = active
    ? [...active.messages].reverse().find(m => m.role === "assistant")
    : undefined;
  const coreState: PlasmaCoreState =
    notice || lastAssistant?.status === "error"
      ? "error"
      : busy
        ? lastAssistant?.content
          ? "generating"
          : "thinking"
        : inputFocused
          ? "listening"
          : "idle";

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 5) return "Burning the midnight oil";
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  }, []);

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folders) map.set(folder.id, folder.name);
    return map;
  }, [folders]);

  const storageStats = useMemo(
    () => (settingsOpen ? computeStorageStats(conversations, folders) : null),
    [settingsOpen, conversations, folders]
  );

  const archivedConversations = useMemo(
    () =>
      conversations
        .filter(conversation => conversation.archived)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations]
  );

  const folderCounts = useMemo(() => {
    const folderIds = new Set(folders.map(folder => folder.id));
    const byId = new Map<string, number>();
    let all = 0;
    let unfiled = 0;
    let pinned = 0;

    for (const conversation of conversations) {
      if (conversation.archived) continue;
      all += 1;
      if (conversation.pinned) pinned += 1;
      if (conversation.folderId && folderIds.has(conversation.folderId)) {
        byId.set(
          conversation.folderId,
          (byId.get(conversation.folderId) ?? 0) + 1
        );
      } else {
        // Orphaned references are safely treated as unfiled. The refresh
        // path also clears them in memory; this keeps the count correct
        // during the interval between a load and that normalization.
        unfiled += 1;
      }
    }

    return { all, unfiled, pinned, byId };
  }, [conversations, folders]);

  const folderConversations = useMemo(
    () => filterConversationsByFolder(conversations, folders, activeFolder),
    [conversations, folders, activeFolder]
  );

  const visible = useMemo(
    () =>
      filterBySearchAndScope(folderConversations, query, {
        scope: searchScope,
        quickFilter,
      }),
    [folderConversations, query, searchScope, quickFilter]
  );

  const archivedVisible = useMemo(
    () =>
      filterBySearchAndScope(archivedConversations, archivedQuery, {
        scope: searchScope,
        quickFilter,
      }),
    [archivedConversations, archivedQuery, searchScope, quickFilter]
  );

  const selectionVisible = showArchived ? archivedVisible : visible;
  const selectedVisible = useMemo(
    () => selectionVisible.filter(conversation => selectedIds.has(conversation.id)),
    [selectionVisible, selectedIds]
  );
  const selectedCount = selectedVisible.length;

  // Selection is always a subset of the current visible list. This also
  // removes IDs after a refresh, import, delete, or another tab changes data.
  useEffect(() => {
    const current = selectedIdsRef.current;
    if (current.size === 0) return;
    const visibleIds = selectionVisible.map(conversation => conversation.id);
    const next = pruneConversationSelection(current, visibleIds);
    const changed =
      next.size !== current.size || [...next].some(id => !current.has(id));
    if (changed) {
      selectedIdsRef.current = next;
      setSelectedIds(next);
    }
  }, [selectionVisible]);

  // Load conversations and folders.
  const refresh = useCallback(async () => {
    const [cs, fs] = await Promise.all([
      getConversations(),
      getFolders()
    ]);

    // Imports and older versions can contain a folder reference whose
    // folder no longer exists. Never hide those conversations: show them
    // as unfiled and let a later save persist the safe value.
    const normalized = normalizeFolderReferences(cs, fs);
    setConversations([...normalized].sort(compareConversations));
    setFolders(fs);
  }, []);

  useEffect(() => {
    refresh().catch(() => {
      setNotice(
        "Local storage could not be opened. Try a modern browser with site storage enabled."
      );
    });

    fetch("/api/health")
      .then(r => r.json())
      .then(d => setApiConfigured(d.configured))
      .catch(() => setApiConfigured(false));

    // Storage keys intentionally keep their pre-rebrand names
    // ("koppugpt-*") so existing users keep settings/conversations.
    const savedTheme = localStorage.getItem("koppugpt-theme");
    if (isThemePreference(savedTheme)) {
      setThemePref(savedTheme);
      setTheme(savedTheme === "system" ? resolveSystemTheme() : savedTheme);
    }
    themeInitializedRef.current = true;

    const savedModel = localStorage.getItem("koppugpt-model");
    if (isChatMode(savedModel)) {
      setModel(savedModel);
      modelRef.current = savedModel;
    }

    const savedSendOnEnter = localStorage.getItem(SEND_ON_ENTER_KEY);
    if (savedSendOnEnter === "false") setSendOnEnter(false);
  }, [refresh]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    confirmDeleteRef.current = confirmDelete;
  }, [confirmDelete]);

  useEffect(() => {
    confirmArchivedDeleteRef.current = confirmArchivedDelete;
  }, [confirmArchivedDelete]);

  useEffect(() => {
    confirmFolderDeleteRef.current = confirmFolderDelete;
  }, [confirmFolderDelete]);

  useEffect(() => {
    folderDialogRef.current = folderDialog;
  }, [folderDialog]);

  useEffect(() => {
    moveDialogRef.current = moveDialogId;
  }, [moveDialogId]);

  useEffect(() => {
    openMenuIdRef.current = openMenuId;
  }, [openMenuId]);

  useEffect(() => {
    headerMenuOpenRef.current = headerMenuOpen;
  }, [headerMenuOpen]);

  useEffect(() => {
    pendingImportRef.current = pendingImport;
  }, [pendingImport]);

  useEffect(() => {
    importBusyRef.current = importBusy;
  }, [importBusy]);

  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);

  useEffect(() => {
    selectionModeRef.current = selectionMode;
  }, [selectionMode]);

  useEffect(() => {
    bulkDialogRef.current = bulkDialog;
  }, [bulkDialog]);

  // Reset transient header menu/rename when switching conversations.
  useEffect(() => {
    setHeaderMenuOpen(false);
    setHeaderRenaming(false);
  }, [activeId]);

  // A folder can be deleted in another tab. Fall back to the complete
  // conversation list instead of leaving a permanent, empty filter.
  useEffect(() => {
    if (
      typeof activeFolder === "object" &&
      !folders.some(folder => folder.id === activeFolder.id)
    ) {
      setActiveFolder("all");
    }
  }, [activeFolder, folders]);

  useEffect(() => {
    if (moveFolderId && !folders.some(folder => folder.id === moveFolderId)) {
      setMoveFolderId("");
    }
  }, [folders, moveFolderId]);

  // Close the conversation actions menu on any outside click.
  useEffect(() => {
    if (!openMenuId) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest(`[data-conv-menu="${openMenuId}"]`)) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [openMenuId]);

  // Close the header actions menu on any outside click.
  useEffect(() => {
    if (!headerMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest("[data-header-menu]")) {
        setHeaderMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [headerMenuOpen]);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 2800);
  };

  const replaceSelection = useCallback((next: ReadonlySet<string>) => {
    selectedIdsRef.current = next;
    setSelectedIds(next);
  }, []);

  const clearSelection = useCallback(
    () => replaceSelection(new Set()),
    [replaceSelection]
  );

  const exitSelection = useCallback(() => {
    clearSelection();
    selectionModeRef.current = false;
    bulkDialogRef.current = null;
    setSelectionMode(false);
    setBulkDialog(null);
    setBulkFolderId("");
  }, [clearSelection]);

  const startSelection = useCallback(() => {
    replaceSelection(new Set());
    selectionModeRef.current = true;
    setSelectionMode(true);
  }, [replaceSelection]);

  const toggleSelection = useCallback((id: string) => {
    replaceSelection(toggleConversationSelection(selectedIdsRef.current, id));
    selectionModeRef.current = true;
    setSelectionMode(true);
  }, [replaceSelection]);

  const selectAllVisible = () => {
    replaceSelection(
      selectVisibleConversations(selectionVisible.map(c => c.id))
    );
    selectionModeRef.current = true;
    setSelectionMode(true);
  };

  const openConversation = (id: string) => {
    if (selectionMode || selectedIdsRef.current.size > 0) exitSelection();
    setActiveId(id);
    setMobileMenu(false);
  };

  const selectMode = (nextMode: ChatMode) => {
    setModel(nextMode);
    modelRef.current = nextMode;
    localStorage.setItem("koppugpt-model", nextMode);
  };

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = chatScrollRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowScrollDown(false);
    el.scrollTo({ top: el.scrollHeight, behavior });
  };

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    modelRef.current = model;
  }, [model]);

  useEffect(() => {
    const resolved =
      themePref === "system" ? resolveSystemTheme() : themePref;
    setTheme(resolved);
    document.documentElement.dataset.theme = resolved;
    if (themeInitializedRef.current) {
      localStorage.setItem("koppugpt-theme", themePref);
    }

    if (themePref !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent) => {
      const next: ResolvedTheme = e.matches ? "light" : "dark";
      setTheme(next);
      document.documentElement.dataset.theme = next;
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themePref]);

  // A new conversation view starts stuck to the bottom.
  useEffect(() => {
    stickToBottomRef.current = true;
    setShowScrollDown(false);
  }, [activeId]);

  // Keep up with streaming output without fighting the user: scroll
  // only when stuck to the bottom, and use instant positioning while
  // generating (repeatedly restarting a smooth animation on every
  // streamed flush is janky and expensive); smooth-scroll once when
  // generation settles.
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    if (!active?.messages?.length) {
      el.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    if (!stickToBottomRef.current) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: busy ? "auto" : "smooth"
    });
  }, [active?.messages, busy]);

  // Advertised shortcuts: Cmd/Ctrl+K = new conversation (shown on the
  // New conversation button), "/" = focus conversation search (shown in
  // the search box). Never hijack typing in inputs, and let Escape close
  // transient surfaces cleanly.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        exitSelection();
        setActiveId(null);
        setInput("");
        setNotice("");
        setShowArchived(false);
        setMobileMenu(false);
        textareaRef.current?.focus();
        return;
      }

      if (e.key === "Escape") {
        if (pendingImportRef.current) {
          if (!importBusyRef.current) {
            setPendingImport(null);
          }
          return;
        }
        // Bulk dialogs use the same Escape and focus behavior as existing
        // in-app confirmations, but cannot be dismissed while writing.
        if (bulkDialogRef.current) {
          if (!bulkBusyRef.current) {
            setBulkDialog(null);
            setBulkFolderId("");
          }
          return;
        }
        // Priority: delete confirmation first, then the actions menu
        // (returning focus to its trigger), then other surfaces.
        if (confirmDeleteRef.current) {
          setConfirmDelete(null);
          return;
        }
        if (confirmArchivedDeleteRef.current) {
          const target = confirmArchivedDeleteRef.current;
          setConfirmArchivedDelete(null);
          if (target) {
            requestAnimationFrame(() =>
              menuTriggerRefs.current.get(target.id)?.focus()
            );
          }
          return;
        }
        if (confirmFolderDeleteRef.current) {
          setConfirmFolderDelete(null);
          return;
        }
        if (folderDialogRef.current) {
          if (!folderSavingRef.current) {
            setFolderDialog(null);
            setFolderError("");
            setFolderSaving(false);
          }
          return;
        }
        if (moveDialogRef.current) {
          setMoveDialogId(null);
          return;
        }
        if (headerMenuOpenRef.current) {
          setHeaderMenuOpen(false);
          return;
        }
        if (openMenuIdRef.current) {
          const id = openMenuIdRef.current;
          setOpenMenuId(null);
          menuTriggerRefs.current.get(id)?.focus();
          return;
        }
        if (selectionModeRef.current || selectedIdsRef.current.size > 0) {
          exitSelection();
          return;
        }
        setSettingsOpen(false);
        setMobileMenu(false);
        return;
      }

      if (e.key === "/" && !typing) {
        e.preventDefault();
        setSidebarOpen(true);
        searchRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exitSelection]);

  // Save a conversation locally. Writes for the same conversation are
  // serialized through a per-conversation promise chain so a slower,
  // older write can never land after (and overwrite) a newer one.
  const persist = async (
    next: Conversation,
    { updateView = true }: { updateView?: boolean } = {}
  ): Promise<boolean> => {
    const previous =
      persistQueueRef.current.get(next.id) ?? Promise.resolve();

    const run = previous
      .catch(() => undefined)
      .then(async () => {
        // A stream can finish while a folder move, archive, restore, or
        // folder deletion is in progress. Relationship metadata must come
        // from the latest rendered state, not an older send snapshot.
        const latest = conversationsRef.current.find(c => c.id === next.id);
        const archiveChanged =
          latest && Boolean(latest.archived) !== Boolean(next.archived);
        const toSave =
          latest &&
          (latest.folderId !== next.folderId || archiveChanged)
            ? {
                ...next,
                folderId: latest.folderId,
                archived: latest.archived
              }
            : next;
        let saved = true;

        try {
          await saveConversation(toSave);
        } catch {
          saved = false;
          // Storage full/blocked: keep the conversation in memory and
          // tell the user, instead of failing the send() that called
          // persist() (which would strand a "streaming" placeholder).
          setNotice(
            "Local storage could not save this conversation. " +
              "It remains in memory only — export it before reloading."
          );
        }

        if (updateView) {
          setConversations(prev => {
            const current = prev.find(c => c.id === next.id);
            const view =
              current &&
              (current.folderId !== toSave.folderId ||
                Boolean(current.archived) !== Boolean(toSave.archived))
                ? {
                    ...toSave,
                    folderId: current.folderId,
                    archived: current.archived
                  }
                : toSave;
            return [view, ...prev.filter(c => c.id !== next.id)].sort(
              compareConversations
            );
          });
        }
        return saved;
      });

    persistQueueRef.current.set(next.id, run);

    try {
      return await run;
    } finally {
      if (persistQueueRef.current.get(next.id) === run) {
        persistQueueRef.current.delete(next.id);
      }
    }
  };

  // Reflect a conversation's streaming state in both the synchronous ref
  // (send guard) and React state (rendering).
  const setStreaming = (id: string, on: boolean) => {
    if (on) streamingRef.current.add(id);
    else streamingRef.current.delete(id);
    setStreamingIds(new Set(streamingRef.current));
  };

  // True only while `controller` is still the latest request for its
  // conversation. Stale requests must not update state or IndexedDB.
  const isCurrentRequest = (
    id: string,
    seq: number,
    controller: AbortController
  ) =>
    requestSeqRef.current.get(id) === seq &&
    controllersRef.current.get(id) === controller;

  // Cancel and invalidate any in-flight request for a conversation, e.g.
  // when it is deleted or all data is replaced. Removing the sequence
  // entry makes isCurrentRequest false for the in-flight request, turning
  // its completion callbacks into no-ops, so it cannot resurrect or
  // overwrite the conversation afterwards. (Deleting rather than
  // incrementing also keeps the map bounded to in-flight conversations.)
  const invalidateRequest = (id: string) => {
    requestSeqRef.current.delete(id);
    controllersRef.current.get(id)?.abort();
    controllersRef.current.delete(id);
    if (streamingRef.current.delete(id)) {
      setStreamingIds(new Set(streamingRef.current));
    }
  };

  const invalidateAllRequests = () => {
    for (const id of [...controllersRef.current.keys()]) {
      invalidateRequest(id);
    }
  };

  const newChat = () => {
    exitSelection();
    // Deliberately do not abort anything or reset any streaming state
    // here: a response still generating for the previous conversation
    // keeps streaming into that conversation in the background, and this
    // new conversation is usable immediately because `busy` is derived
    // from the active conversation only.
    setActiveId(null);
    setInput("");
    setNotice("");
    setShowArchived(false);
    setMobileMenu(false);
    textareaRef.current?.focus();
  };

  const closeFolderDialog = () => {
    if (folderSavingRef.current) return;
    setFolderDialog(null);
    setFolderDraft("");
    setFolderError("");
    setFolderSaving(false);
  };

  const openCreateFolder = () => {
    setFolderDraft("");
    setFolderError("");
    setFolderDialog({ mode: "create" });
    setOpenMenuId(null);
  };

  const openRenameFolder = (folder: Folder) => {
    setFolderDraft(folder.name);
    setFolderError("");
    setFolderDialog({ mode: "rename", folder });
    setOpenMenuId(null);
  };

  const submitFolder = async () => {
    if (!folderDialog || folderSavingRef.current) return;
    const editing =
      folderDialog.mode === "rename" ? folderDialog.folder : null;
    const error = getFolderNameError(
      folderDraft,
      folders,
      editing?.id
    );

    if (error) {
      setFolderError(
        error === "empty"
          ? "Enter a folder name."
          : error === "too_long"
            ? "Folder names must be 40 characters or fewer."
            : "A folder with this name already exists."
      );
      return;
    }

    const name = normalizeFolderName(folderDraft);
    folderSavingRef.current = true;
    setFolderSaving(true);
    try {
      if (editing) {
        const updated = { ...editing, name };
        await saveFolder(updated);
        setFolders(previous =>
          previous.map(folder => (folder.id === updated.id ? updated : folder))
        );
        showToast("Folder renamed");
      } else {
        const folder: Folder = { id: uid(), name, createdAt: now() };
        await saveFolder(folder);
        setFolders(previous =>
          [...previous, folder].sort((a, b) => a.createdAt - b.createdAt)
        );
        showToast("Folder created");
      }
    } catch {
      setFolderError(
        "The folder could not be saved on this device. Try again."
      );
      return;
    } finally {
      folderSavingRef.current = false;
      setFolderSaving(false);
    }
    closeFolderDialog();
  };

  const selectFolder = (view: FolderView) => {
    exitSelection();
    setActiveFolder(view);
    setShowArchived(false);
    setOpenMenuId(null);
    if (active?.archived) setActiveId(null);
  };

  const toggleArchived = () => {
    exitSelection();
    setShowArchived(value => !value);
    setOpenMenuId(null);
    setActiveId(null);
    setNotice("");
  };

  const updateSearch = (value: string) => {
    if (selectionMode || selectedIdsRef.current.size > 0) exitSelection();
    if (showArchived) setArchivedQuery(value);
    else setQuery(value);
  };

  // Keep the synchronous snapshot used by streaming saves in step with
  // immediate visual updates. This prevents late stream snapshots from
  // restoring old folder or archive relationships.
  const updateConversationInView = (
    id: string,
    updates: Partial<Conversation>
  ) => {
    conversationsRef.current = conversationsRef.current.map(conversation =>
      conversation.id === id
        ? { ...conversation, ...updates }
        : conversation
    );
    setConversations(previous =>
      previous.map(conversation =>
        conversation.id === id
          ? { ...conversation, ...updates }
          : conversation
      )
    );
  };

  const setConversationFolderInView = (
    id: string,
    folderId: string | null
  ) => updateConversationInView(id, { folderId });

  const moveConversation = async (
    conversation: Conversation,
    folderId: string | null
  ): Promise<boolean> => {
    if (folderId && !folders.some(folder => folder.id === folderId)) {
      setNotice("That folder no longer exists. Choose another destination.");
      return false;
    }

    const latest =
      conversationsRef.current.find(c => c.id === conversation.id) ??
      conversation;
    if (
      latest.folderId === folderId ||
      (!latest.folderId && folderId === null)
    ) {
      return true;
    }

    // Update the list before the asynchronous IndexedDB write so the
    // destination/source counts and filtering respond immediately.
    setConversationFolderInView(latest.id, folderId);
    const saved = await persist(
      { ...latest, folderId },
      { updateView: false }
    );
    if (!saved) {
      // Restore only the relationship; any messages streamed while the
      // write was pending remain untouched.
      setConversationFolderInView(latest.id, latest.folderId ?? null);
      return false;
    }

    const destination = folderId
      ? folders.find(folder => folder.id === folderId)
      : null;
    showToast(
      destination
        ? `Moved to ${destination.name}`
        : "Removed from folder"
    );
    return true;
  };

  const openMoveDialog = (conversation: Conversation) => {
    const currentFolder =
      conversation.folderId &&
      folders.some(folder => folder.id === conversation.folderId)
        ? conversation.folderId
        : "";
    setMoveFolderId(currentFolder);
    setMoveDialogId(conversation.id);
    setOpenMenuId(null);
  };

  // Stop generation for the conversation on screen only; streams running
  // in other conversations keep going. The streaming flag is cleared by
  // send()'s finally block once the AbortError has propagated and the
  // stopped snapshot has been persisted, so a follow-up message cannot
  // race the stopped request's final write.
  const stop = () => {
    if (!activeId) return;
    controllersRef.current.get(activeId)?.abort();
  };

  // Run one generation for a prepared conversation snapshot whose last
  // message is the streaming assistant placeholder. Shared by send(),
  // regenerate(), and editAndResend() below so every path gets identical
  // streaming, attribution, persistence, and stale-request handling.
  const startGeneration = async (
    base: Conversation,
    assistantMessage: Message
  ) => {
    const conversationId = base.id;

    if (streamingRef.current.has(conversationId)) return;

    const seq = (requestSeqRef.current.get(conversationId) ?? 0) + 1;
    requestSeqRef.current.set(conversationId, seq);

    const controller = new AbortController();
    controllersRef.current.set(conversationId, controller);
    setStreaming(conversationId, true);

    setActiveId(conversationId);
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    // Update the interface immediately without waiting for IndexedDB.
    setConversations(prev =>
      [base, ...prev.filter(c => c.id !== base.id)]
    );

    // Partial answer accumulated by this request only. Declared outside
    // the try block so the stopped/error paths below can use it.
    let answer = "";

    // Client-side timing (console only, no content is logged): when
    // the first visible content was rendered and total generation
    // time. The server emits the authoritative per-request timing log.
    const sendStartedAt = performance.now();
    let firstVisibleMs: number | undefined;

    // Model attribution for THIS response. Two facts are kept apart:
    // - responseModelId/Name: model RESOLVED BY THE SHANKARGPT BACKEND
    //   for the requested category (response headers). Alone, this does
    //   NOT prove NVIDIA served that model.
    // - responseReportedModelId: model ACTUALLY REPORTED BY NVIDIA in
    //   the upstream stream metadata, when present.
    // Neither is derived from the currently selected mode in the UI, so
    // attribution stays attached to the correct response even if the
    // user switches mode or conversation while generating.
    let responseModelId: string | undefined;
    let responseModelName: string | undefined;
    let responseReportedModelId: string | undefined;
    // Routing attribution from response headers: requested mode, final
    // category, Auto routing, and any disclosed fallback.
    let responseRequestedMode: Message["requestedMode"];
    let responseCategory: Message["category"];
    let responseAutoRouted: boolean | undefined;
    let responseFallbackUsed: boolean | undefined;
    let responseFallbackFromModelId: string | undefined;

    // Display name is only valid alongside the resolved ID it names:
    // if NVIDIA reported serving a different model, the resolved name
    // must not be shown paired with the reported ID.
    const resolvedModelName = () =>
      responseReportedModelId &&
      responseModelId &&
      responseReportedModelId !== responseModelId
        ? undefined
        : responseModelName;

    // Reflect the model attribution collected so far onto this
    // request's assistant message in state (no-op if superseded).
    const applyModelInfo = () => {
      if (!isCurrentRequest(conversationId, seq, controller)) return;

      setConversations(prev =>
        prev.map(c =>
          c.id === conversationId
            ? {
                ...c,
                messages: c.messages.map(m =>
                  m.id === assistantMessage.id
                    ? {
                        ...m,
                        modelId: responseModelId,
                        modelName: resolvedModelName(),
                        reportedModelId: responseReportedModelId,
                        requestedMode: responseRequestedMode,
                        category: responseCategory,
                        autoRouted: responseAutoRouted,
                        fallbackUsed: responseFallbackUsed,
                        fallbackFromModelId: responseFallbackFromModelId
                      }
                    : m
                )
              }
            : c
        )
      );
    };

    // Snapshot to persist when this request settles. Conversation fields
    // come from the latest rendered state (preserving e.g. a rename made
    // while streaming); the message list is this request's, ending with
    // its assistant message set to `content` and carrying this
    // response's model attribution.
    const snapshot = (
      assistantContent: string,
      status?: Message["status"]
    ): Conversation => {
      const latest = conversationsRef.current.find(
        c => c.id === conversationId
      );
      const latestAssistant = latest?.messages.find(
        m => m.id === assistantMessage.id
      );

      const reportedDiffers =
        responseReportedModelId &&
        responseModelId &&
        responseReportedModelId !== responseModelId;

      return {
        ...(latest ?? base),
        messages: base.messages.map(m =>
          m.id === assistantMessage.id
            ? {
                ...m,
                content: assistantContent,
                status,
                modelId: responseModelId ?? latestAssistant?.modelId,
                modelName: reportedDiffers
                  ? undefined
                  : responseModelName ?? latestAssistant?.modelName,
                reportedModelId:
                  responseReportedModelId ??
                  latestAssistant?.reportedModelId,
                requestedMode:
                  responseRequestedMode ?? latestAssistant?.requestedMode,
                category: responseCategory ?? latestAssistant?.category,
                autoRouted:
                  responseAutoRouted ?? latestAssistant?.autoRouted,
                fallbackUsed:
                  responseFallbackUsed ?? latestAssistant?.fallbackUsed,
                fallbackFromModelId:
                  responseFallbackFromModelId ??
                  latestAssistant?.fallbackFromModelId
              }
            : m
        ),
        updatedAt: now()
      };
    };

    try {
      // Token-budgeted history (recent context + opening exchange when
      // it fits) instead of the full transcript: keeps requests within
      // server limits and time-to-first-token bounded on long chats.
      const history = buildApiHistory(
        base.messages.filter(m => m.id !== assistantMessage.id)
      );

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          messages: history,
          model: modelRef.current
        }),
        signal: controller.signal
      });

      // The server resolves the selected category to an actual NVIDIA
      // model ID from its own allowlist and reports it here; the client
      // never supplies a model ID. Read this before the ok check so
      // failed responses are attributed to the attempted model as well.
      const headerModelId =
        response.headers.get("x-shankargpt-model-id")?.trim() || undefined;
      const headerModelName =
        response.headers.get("x-shankargpt-model-name")?.trim() || undefined;
      const headerRequestedMode =
        response.headers.get("x-shankargpt-requested-mode")?.trim() || undefined;
      const headerCategory =
        response.headers.get("x-shankargpt-category")?.trim() || undefined;
      const headerAutoRouted =
        response.headers.get("x-shankargpt-auto-routed")?.trim();
      const headerFallbackUsed =
        response.headers.get("x-shankargpt-fallback-used")?.trim();
      const headerFallbackFrom =
        response.headers.get("x-shankargpt-fallback-from-model-id")?.trim() ||
        undefined;
      if (
        headerRequestedMode === "auto" ||
        headerRequestedMode === "reasoning" ||
        headerRequestedMode === "coding" ||
        headerRequestedMode === "general" ||
        headerRequestedMode === "fast"
      ) {
        responseRequestedMode = headerRequestedMode;
      }
      if (
        headerCategory === "reasoning" ||
        headerCategory === "coding" ||
        headerCategory === "general" ||
        headerCategory === "fast"
      ) {
        responseCategory = headerCategory;
      }
      if (headerAutoRouted === "true" || headerAutoRouted === "false") {
        responseAutoRouted = headerAutoRouted === "true";
      }
      if (headerFallbackUsed === "true") {
        responseFallbackUsed = true;
        responseFallbackFromModelId = headerFallbackFrom;
      }

      if (
        headerModelId ||
        headerModelName ||
        responseRequestedMode ||
        responseCategory ||
        responseFallbackUsed
      ) {
        responseModelId = headerModelId ?? responseModelId;
        responseModelName = headerModelName ?? responseModelName;
        applyModelInfo();
      }

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (typeof data.modelId === "string" && data.modelId.trim()) {
          responseModelId = data.modelId.trim();
          if (typeof data.modelName === "string" && data.modelName.trim()) {
            responseModelName = data.modelName.trim();
          }
        }
        throw new Error(
          data.error || `Request failed (${response.status})`
        );
      }

      if (!response.body) {
        throw new Error("The response stream was unavailable.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";

      // Streaming renders are throttled: applying every token delta to
      // React state re-renders the whole app (and re-parses all
      // Markdown) per chunk. Flushing at most every 80-200ms keeps output
      // feeling live while cutting that work by an order of magnitude;
      // the accumulated answer is always flushed on completion.
      let lastFlushAt = 0;
      const flushAnswer = () => {
        if (!isCurrentRequest(conversationId, seq, controller)) return;

        lastFlushAt = Date.now();
        if (answer && firstVisibleMs === undefined) {
          firstVisibleMs = Math.round(performance.now() - sendStartedAt);
        }

        const updatedAt = now();
        setConversations(prev => {
          const index = prev.findIndex(c => c.id === conversationId);
          if (index === -1) return prev;

          const updated = {
            ...prev[index],
            messages: prev[index].messages.map(m =>
              m.id === assistantMessage.id
                ? { ...m, content: answer }
                : m
            ),
            updatedAt
          };

          // Re-insert at the position the shared ordering rule dictates
          // (pinned first, then newest) without re-sorting the whole list
          // on every streamed flush. Ordering is identical to the previous
          // .sort(compareConversations), but historical rows keep their
          // object identity and only the streaming row re-renders.
          const rest = prev.filter((_, i) => i !== index);
          let insertAt = rest.length;
          for (let i = 0; i < rest.length; i++) {
            if (compareConversations(updated, rest[i]) < 0) {
              insertAt = i;
              break;
            }
          }
          return [
            ...rest.slice(0, insertAt),
            updated,
            ...rest.slice(insertAt)
          ];
        });
      };

      const processLine = (line: string) => {
        if (!line.startsWith("data:")) return;

        const payload = line.slice(5).trim();

        if (!payload || payload === "[DONE]") return;

        try {
          const event = JSON.parse(payload);

          // Upstream chunks report the model that actually served them
          // (distinct from the backend-resolved model above). Record it
          // separately; the UI never relabels one as the other.
          const reportedModel =
            typeof event.model === "string" ? event.model.trim() : "";
          if (reportedModel && reportedModel !== responseReportedModelId) {
            responseReportedModelId = reportedModel;
            applyModelInfo();
          }

          const delta = event.choices?.[0]?.delta?.content;

          if (typeof delta === "string" && delta.length > 0) {
            // A superseded request (stopped, deleted, or replaced by a
            // newer send in this conversation) must never write into
            // state again, even if a chunk slips through before the
            // abort takes effect.
            if (!isCurrentRequest(conversationId, seq, controller)) return;

            answer += delta;
            // Longer answers cost more per Markdown re-parse, so back
            // the flush rate off as the answer grows (still visually
            // live, and the final flush is unconditional).
            const flushIntervalMs = answer.length > 8_000 ? 200 : 80;
            if (Date.now() - lastFlushAt >= flushIntervalMs) {
              flushAnswer();
            }
          }
        } catch {
          // Ignore invalid or non-JSON SSE frames.
        }
      };

      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";

        for (const line of lines) {
          processLine(line);
        }
      }

      // Process any remaining data in the final chunk.
      buffer += decoder.decode();

      if (buffer.trim()) {
        processLine(buffer);
      }

      flushAnswer();

      // Persist only if this is still the current request for this
      // conversation; a stale request finishing late must not overwrite
      // a newer conversation state or IndexedDB entry.
      if (isCurrentRequest(conversationId, seq, controller)) {
        await persist(
          snapshot(answer || "ShankarGPT returned an empty response.")
        );
      }

    } catch (error) {
      // Stopped by the user if our own signal fired - check the signal
      // as well as the error name (stream-read aborts are not named
      // consistently across browsers).
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        // Persist the partial answer unless this request has meanwhile
        // been superseded (newer send, deletion, import, clear-all), in
        // which case writing anything would clobber the newer state.
        if (isCurrentRequest(conversationId, seq, controller)) {
          await persist(snapshot(answer || "Generation stopped."));
        }

      } else {
        const message =
          error instanceof Error
            ? error.message
            : "Something went wrong.";

        if (isCurrentRequest(conversationId, seq, controller)) {
          // Preserve any partial answer produced before the failure
          // (e.g. an upstream disconnect mid-stream) instead of
          // replacing it wholesale with the error text.
          await persist(
            snapshot(
              answer
                ? `${answer}\n\n---\nGeneration interrupted: ${message}`
                : message,
              "error"
            )
          );
        }
      }

    } finally {
      // Only clear the bookkeeping if this request is still the
      // registered one for its conversation. A stale request finishing
      // late must not mark a newer request as finished or detach its
      // controller. Clearing is also scoped to this conversation, so a
      // background request finishing cannot affect the conversation
      // currently on screen.
      if (controllersRef.current.get(conversationId) === controller) {
        controllersRef.current.delete(conversationId);
        if (requestSeqRef.current.get(conversationId) === seq) {
          requestSeqRef.current.delete(conversationId);
        }
        setStreaming(conversationId, false);

        // Client-side timing summary (durations/counts only, never
        // message content). Authoritative timing is logged server-side.
        console.debug(
          "[shankargpt timing]",
          JSON.stringify({
            selectedMode: modelRef.current,
            resolvedModelId: responseModelId,
            reportedModelId: responseReportedModelId,
            requestedMode: responseRequestedMode,
            category: responseCategory,
            autoRouted: responseAutoRouted,
            fallbackUsed: responseFallbackUsed,
            firstVisibleMs,
            totalMs: Math.round(performance.now() - sendStartedAt),
            outputChars: answer.length
          })
        );
      }
    }
  };

  // Send a new user message (composer, Enter key, suggestion cards).
  const send = async (text = input) => {
    const content = text.trim();

    if (!content) return;
    if (active?.archived) {
      setNotice("Restore this archived conversation before sending a message.");
      return;
    }

    // Block only re-sending in the same conversation while it is still
    // generating. A new conversation (activeId === null) or a different
    // idle conversation is never blocked by another conversation's
    // in-flight request. Guard on the ref so this holds even before
    // React has re-rendered the previous send.
    if (activeId && streamingRef.current.has(activeId)) return;

    const staleIndex = active ? firstRegenerationIndex(active.messages) : -1;
    if (staleIndex >= 0) {
      setNotice(
        "Later responses need regeneration. Select Regenerate on a marked response before sending a new message."
      );
      return;
    }
    const contextMessages = active ? active.messages : [];
    setNotice("");

    const userMessage: Message = {
      id: uid(),
      role: "user",
      content,
      createdAt: now()
    };

    const assistantMessage: Message = {
      id: uid(),
      role: "assistant",
      content: "",
      createdAt: now(),
      status: "streaming"
    };

    const hasUserMessage = active?.messages.some(message => message.role === "user");
    const shouldGenerateTitle = Boolean(
      active && !hasUserMessage && canUseAutomaticTitle(active)
    );
    const base: Conversation = active
      ? {
          ...active,
          title: shouldGenerateTitle ? generateConversationTitle(content) : active.title,
          titleSource: shouldGenerateTitle ? "auto" : active.titleSource,
          messages: [
            ...contextMessages,
            userMessage,
            assistantMessage
          ],
          updatedAt: now()
        }
      : {
          id: uid(),
          title: generateConversationTitle(content),
          titleSource: "auto",
          messages: [userMessage, assistantMessage],
          createdAt: now(),
          updatedAt: now()
        };

    if (content.length > MAX_MESSAGE_CHARS) {
      setNotice(
        `This message is too long (${content.length.toLocaleString()} characters). Please keep messages under ${MAX_MESSAGE_CHARS.toLocaleString()} characters.`
      );
      return;
    }

    await startGeneration(base, assistantMessage);
  };

  // Continue generating from the latest assistant response without
  // overwriting or discarding the existing reply.
  const continueResponse = useCallback(async () => {
    const conversationId = activeIdRef.current;
    if (!conversationId || streamingRef.current.has(conversationId)) return;
    const conv = conversationsRef.current.find(c => c.id === conversationId);
    if (!conv) return;
    if (conv.archived) {
      setNotice("Restore this archived conversation before continuing.");
      return;
    }
    if (firstRegenerationIndex(conv.messages) >= 0) {
      setNotice(
        "Later responses need regeneration. Select Regenerate on a marked response first."
      );
      return;
    }
    setNotice("");
    const userMessage: Message = {
      id: uid(),
      role: "user",
      content: "Continue directly from where you left off without repeating earlier text.",
      createdAt: now(),
    };
    const assistantMessage: Message = {
      id: uid(),
      role: "assistant",
      content: "",
      createdAt: now(),
      status: "streaming",
    };
    await startGeneration(
      {
        ...conv,
        messages: [...conv.messages, userMessage, assistantMessage],
        updatedAt: now(),
      },
      assistantMessage
    );
    // startGeneration only reads refs, setters, and modelRef.current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Regenerate (or retry after an error): drop the old assistant
  // message and re-ask its user turn with the currently selected mode.
  // Stable callback reading refs so memoized message rows keep their
  // referential props during streaming.
  const regenerate = useCallback(
    async (assistantId: string) => {
      const conversationId = activeIdRef.current;
      if (!conversationId || streamingRef.current.has(conversationId)) return;
      const conv = conversationsRef.current.find(c => c.id === conversationId);
      if (!conv) return;
      if (conv.archived) {
        setNotice("Restore this archived conversation before regenerating.");
        return;
      }
      const requestedIndex = conv.messages.findIndex(m => m.id === assistantId);
      if (requestedIndex < 1 || conv.messages[requestedIndex].role !== "assistant") return;

      // If several responses were invalidated by an edit, regenerate from
      // the earliest stale response and discard later turns. This keeps the
      // request context consistent with the edited user message.
      const staleIndex = firstRegenerationIndex(conv.messages);
      const idx = staleIndex >= 0 && staleIndex <= requestedIndex
        ? staleIndex
        : requestedIndex;
      if (idx < 1 || conv.messages[idx].role !== "assistant") return;
      if (conv.messages[idx - 1].role !== "user") return;

      setNotice("");
      const assistantMessage: Message = {
        id: uid(),
        role: "assistant",
        content: "",
        createdAt: now(),
        status: "streaming"
      };
      const contextMessages = withoutStaleResponses(conv.messages.slice(0, idx));
      await startGeneration(
        {
          ...conv,
          messages: [...contextMessages, assistantMessage],
          updatedAt: now()
        },
        assistantMessage
      );
    },
    // startGeneration is recreated per render but only reads refs,
    // setters, and modelRef.current, so capturing the first instance
    // is safe and keeps memoized rows stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // Save an inline user-message edit without starting a request. Later
  // responses remain visible but are explicitly marked for regeneration.
  const editAndResend = useCallback(
    async (userId: string, content: string): Promise<boolean> => {
      const conversationId = activeIdRef.current;
      if (!conversationId || streamingRef.current.has(conversationId)) {
        setNotice("Wait for the current response to finish before editing.");
        return false;
      }
      const conv = conversationsRef.current.find(c => c.id === conversationId);
      if (!conv) return false;
      if (conv.archived) {
        setNotice("Restore this archived conversation before editing.");
        return false;
      }
      if (!content.trim()) {
        setNotice("Message cannot be empty.");
        return false;
      }

      const targetIndex = conv.messages.findIndex(message => message.id === userId);
      const existingStaleIndex = firstRegenerationIndex(conv.messages);
      if (existingStaleIndex >= 0 && targetIndex > existingStaleIndex) {
        setNotice("Regenerate or discard the earlier stale response before editing a later message.");
        return false;
      }

      const result = editUserMessage(conv.messages, userId, content);
      if (!result.edited) return false;

      const firstUserIndex = conv.messages.findIndex(message => message.role === "user");
      const firstUser = conv.messages[firstUserIndex];
      const isFirstUserMessage = firstUser?.id === userId;
      const shouldRetitle = Boolean(
        isFirstUserMessage && firstUser &&
        canUseAutomaticTitle(conv)
      );
      const title = shouldRetitle ? generateConversationTitle(content) : conv.title;
      const titleSource = shouldRetitle ? "auto" : conv.titleSource;
      const updatedAt = now();
      const next: Conversation = {
        ...conv,
        title,
        titleSource,
        messages: result.messages,
        updatedAt,
      };

      // Update the view immediately, then persist the same complete record.
      updateConversationInView(conv.id, {
        title,
        titleSource,
        messages: result.messages,
        updatedAt,
      });
      const saved = await persist(next, { updateView: false });
      if (!saved) {
        updateConversationInView(conv.id, {
          title: conv.title,
          titleSource: conv.titleSource,
          messages: conv.messages,
          updatedAt: conv.updatedAt,
        });
        setNotice("The edit could not be saved. Your previous message was restored.");
        return false;
      }

      if (result.staleResponses > 0) {
        setNotice(
          `Message edited. ${result.staleResponses} later response${result.staleResponses === 1 ? "" : "s"} marked for regeneration. Select Regenerate when ready; no request was sent.`
        );
      } else {
        setNotice("Message edited and saved.");
      }
      showToast("Message edited");
      return true;
    },
    // The callback reads the same refs and setters as the existing generation
    // callbacks, so keeping it stable avoids re-rendering every message row.
    []
  );

  const remove = async (id: string): Promise<boolean> => {
    // Cancel any in-flight generation for this conversation and
    // invalidate its callbacks; otherwise the finishing stream would
    // persist it back to IndexedDB after deletion. Unrelated
    // conversations' streams are untouched.
    invalidateRequest(id);

    try {
      await deleteConversation(id);
    } catch {
      setNotice(
        "That conversation could not be deleted from local storage."
      );
      return false;
    }

    conversationsRef.current = conversationsRef.current.filter(c => c.id !== id);
    setConversations(p => p.filter(c => c.id !== id));

    if (activeId === id) {
      activeIdRef.current = null;
      setActiveId(null);
    }
    return true;
  };

  const cancelDelete = () => {
    const target = confirmDeleteRef.current;
    setConfirmDelete(null);
    if (target && target !== "all") {
      requestAnimationFrame(() =>
        menuTriggerRefs.current.get(target.id)?.focus()
      );
    }
  };

  const confirmDeletion = async () => {
    if (!confirmDeleteRef.current) return;

    if (confirmDeleteRef.current === "all") {
      invalidateAllRequests();
      try {
        // Single transaction across both stores (see storage.ts).
        await clearDatabase();
      } catch {
        setNotice("Local data could not be cleared.");
        return;
      }
      await refresh();
      setActiveId(null);
      setSettingsOpen(false);
      setConfirmDelete(null);
      showToast("All local data deleted");
      return;
    }

    const id = confirmDeleteRef.current.id;
    if (await remove(id)) {
      setConfirmDelete(null);
      setOpenMenuId(prev => (prev === id ? null : prev));
      showToast("Conversation deleted");
    }
  };

  const submitMove = async () => {
    const conversation = conversationsRef.current.find(
      c => c.id === moveDialogId
    );
    if (!conversation) {
      setMoveDialogId(null);
      return;
    }
    const saved = await moveConversation(conversation, moveFolderId || null);
    if (saved) setMoveDialogId(null);
  };

  const confirmFolderDeletion = async () => {
    const folder = confirmFolderDelete ?? confirmFolderDeleteRef.current;
    if (!folder) return;

    const affectedIds = new Set(
      conversationsRef.current
        .filter(conversation => conversation.folderId === folder.id)
        .map(conversation => conversation.id)
    );
    const affectedCount = affectedIds.size;

    // Mark the relationship in the synchronous snapshot before waiting
    // for queued writes. Later stream/rename snapshots will therefore
    // persist the unfiled relationship as well.
    conversationsRef.current = conversationsRef.current.map(conversation =>
      conversation.folderId === folder.id
        ? { ...conversation, folderId: null }
        : conversation
    );
    setConversations(previous =>
      previous.map(conversation =>
        conversation.folderId === folder.id
          ? { ...conversation, folderId: null }
          : conversation
      )
    );

    // Let writes already queued for these conversations finish before the
    // transactional folder deletion. New writes see folderId = null above.
    await Promise.all(
      [...persistQueueRef.current.values()].map(pending =>
        pending.catch(() => undefined)
      )
    );

    try {
      await deleteFolder(folder.id);
    } catch {
      setNotice("The folder could not be deleted. Your conversations are safe.");
      // Restore the optimistic relationship without reloading IndexedDB;
      // reloading could discard a conversation that is still streaming.
      conversationsRef.current = conversationsRef.current.map(conversation =>
        affectedIds.has(conversation.id)
          ? { ...conversation, folderId: folder.id }
          : conversation
      );
      setConversations(previous =>
        previous.map(conversation =>
          affectedIds.has(conversation.id)
            ? { ...conversation, folderId: folder.id }
            : conversation
        )
      );
      setConfirmFolderDelete(null);
      return;
    }

    setFolders(previous => previous.filter(item => item.id !== folder.id));
    // A queued write may have updated the view while deletion was waiting;
    // reapply only folderId so no streamed message is lost.
    conversationsRef.current = conversationsRef.current.map(conversation =>
      conversation.folderId === folder.id
        ? { ...conversation, folderId: null }
        : conversation
    );
    setConversations(previous =>
      previous.map(conversation =>
        conversation.folderId === folder.id
          ? { ...conversation, folderId: null }
          : conversation
      )
    );
    if (
      typeof activeFolder === "object" &&
      activeFolder.id === folder.id
    ) {
      setActiveFolder("unfiled");
    }
    setConfirmFolderDelete(null);
    showToast(
      affectedCount > 0
        ? `Folder deleted. ${affectedCount} conversation${affectedCount === 1 ? "" : "s"} kept as unfiled.`
        : "Folder deleted"
    );
  };

  // Keep Tab focus inside modal dialogs, including their form fields.
  const trapConfirmFocus = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== "Tab") return;
    const focusable = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'
      )
    ).filter(element => !element.hasAttribute("disabled"));
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Arrow-key navigation inside the conversation actions menu.
  const menuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-menu-item]")
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();
    const next =
      e.key === "ArrowDown"
        ? items[(idx + 1) % items.length]
        : items[(idx - 1 + items.length) % items.length];
    next?.focus();
  };

  // Rename/pin merge onto the LATEST rendered conversation rather than
  // the (possibly stale) row snapshot, so they cannot clobber messages
  // streamed in since the menu was opened.
  const latestConversation = (c: Conversation) =>
    conversationsRef.current.find(x => x.id === c.id) ?? c;

  const commitRename = async (
    conversation: Conversation,
    rawTitle: string
  ): Promise<boolean> => {
    const title = limitConversationTitle(
      normalizeConversationTitle(rawTitle)
    );
    if (!title) {
      setNotice("Title cannot be empty.");
      return false;
    }

    const latest = latestConversation(conversation);
    if (title === latest.title && latest.titleSource === "manual") return true;

    const previous = {
      title: latest.title,
      titleSource: latest.titleSource,
      updatedAt: latest.updatedAt,
    };
    const updatedAt = now();
    updateConversationInView(latest.id, {
      title,
      titleSource: "manual",
      updatedAt,
    });

    const saved = await persist(
      { ...latest, title, titleSource: "manual", updatedAt },
      { updateView: false }
    );
    if (!saved) {
      updateConversationInView(latest.id, previous);
      setNotice("The title could not be saved. Your previous title was restored.");
      return false;
    }

    showToast("Conversation renamed");
    return true;
  };

  const togglePin = async (c: Conversation) => {
    const latest = latestConversation(c);
    await persist({
      ...latest,
      pinned: !latest.pinned,
      updatedAt: now()
    });
  };

  const archiveConversation = async (
    conversation: Conversation
  ): Promise<boolean> => {
    const latest = latestConversation(conversation);
    if (latest.archived) return true;

    const wasActive = activeId === latest.id;
    updateConversationInView(latest.id, { archived: true });
    if (wasActive) setActiveId(null);

    const saved = await persist(
      { ...latest, archived: true },
      { updateView: false }
    );
    if (!saved) {
      updateConversationInView(latest.id, { archived: latest.archived });
      if (wasActive && activeIdRef.current === null) {
        setActiveId(latest.id);
      }
      return false;
    }

    showToast("Conversation archived");
    return true;
  };

  const restoreConversation = async (
    conversation: Conversation,
    { preserveView = false }: { preserveView?: boolean } = {}
  ): Promise<boolean> => {
    const latest = latestConversation(conversation);
    if (!latest.archived) return true;

    // Keep a valid folder association. If the folder was deleted while the
    // conversation was archived, restore safely as unfiled.
    const folderId =
      latest.folderId && folders.some(folder => folder.id === latest.folderId)
        ? latest.folderId
        : null;
    updateConversationInView(latest.id, { archived: false, folderId });

    const saved = await persist(
      { ...latest, archived: false, folderId },
      { updateView: false }
    );
    if (!saved) {
      updateConversationInView(latest.id, {
        archived: latest.archived,
        folderId: latest.folderId
      });
      return false;
    }

    if (!preserveView) {
      setShowArchived(false);
      setActiveFolder(folderId ? { id: folderId } : "unfiled");
    }
    showToast("Conversation restored");
    return true;
  };

  const openArchivedConversation = (conversation: Conversation) => {
    if (selectionMode || selectedIdsRef.current.size > 0) exitSelection();
    setActiveId(conversation.id);
    setShowArchived(true);
    setInput("");
    setNotice("");
    setMobileMenu(false);
  };

  const cancelArchivedDelete = () => {
    const target = confirmArchivedDeleteRef.current;
    setConfirmArchivedDelete(null);
    if (target) {
      requestAnimationFrame(() =>
        menuTriggerRefs.current.get(target.id)?.focus()
      );
    }
  };

  const confirmArchivedDeletion = async () => {
    const target = confirmArchivedDelete ?? confirmArchivedDeleteRef.current;
    if (!target) return;
    if (await remove(target.id)) {
      setConfirmArchivedDelete(null);
      setOpenMenuId(null);
      showToast("Archived conversation permanently deleted");
    }
  };

  // Stable callbacks so memoized message rows do not re-render when
  // unrelated state (input, streaming flushes) changes.
  const copy = useCallback(async (id: string, content: string) => {
    if (!(await copyTextToClipboard(content))) {
      setNotice("Copy failed. Your browser blocked clipboard access.");
      return;
    }

    setCopied(id);
    setTimeout(() => setCopied(null), 1400);
  }, []);

  const exportData = () => {
    downloadFile(
      JSON.stringify(
        {
          version: 1,
          exportedAt: new Date().toISOString(),
          conversations,
          folders
        },
        null,
        2
      ),
      "shankargpt-export.json",
      "application/json"
    );
    showToast("Backup exported");
  };

  const exportConversationJson = (conversation: Conversation) => {
    const slug = slugifyFilename(conversation.title);
    downloadFile(
      JSON.stringify(
        {
          version: 1,
          exportedAt: new Date().toISOString(),
          conversations: [conversation],
          folders: conversation.folderId
            ? folders.filter(f => f.id === conversation.folderId)
            : [],
        },
        null,
        2
      ),
      `shankargpt-${slug}.json`,
      "application/json"
    );
    showToast("Exported conversation as JSON");
  };

  const exportConversationMarkdown = (conversation: Conversation) => {
    const slug = slugifyFilename(conversation.title);
    downloadFile(
      conversationToMarkdown(conversation),
      `shankargpt-${slug}.md`,
      "text/markdown;charset=utf-8"
    );
    showToast("Exported conversation as Markdown");
  };

  const executeImport = async (rawData: unknown) => {
    importBusyRef.current = true;
    setImportBusy(true);
    // Only invalidate active streams once the payload is validated and
    // the user has confirmed replacing local data.
    invalidateAllRequests();
    try {
      await replaceDatabase(rawData);
      await refresh();
      exitSelection();
      activeIdRef.current = null;
      setActiveId(null);
      setActiveFolder("all");
      setShowArchived(false);
      setQuery("");
      setArchivedQuery("");
      setQuickFilter("all");
      setSearchScope("all");
      setPendingImport(null);
      setSettingsOpen(false);
      setNotice("Import completed. Previous local data was replaced.");
      showToast("Backup imported");
    } catch {
      setNotice("That file is not a valid ShankarGPT version 1 export. Nothing was imported.");
      setPendingImport(null);
    } finally {
      importBusyRef.current = false;
      setImportBusy(false);
    }
  };

  const importData = async (file?: File) => {
    if (!file) return;
    // Allow re-selecting the same filename later.
    if (importInputRef.current) importInputRef.current.value = "";

    let parsed: unknown;
    let validated: { conversations: Conversation[]; folders: Folder[] };
    try {
      parsed = JSON.parse(await file.text());
      validated = validateImportData(parsed);
    } catch {
      setNotice("That file is not a valid ShankarGPT version 1 export. Nothing was imported.");
      return;
    }

    // If local data already exists, ask for explicit confirmation showing
    // backup vs current counts instead of silently wiping everything.
    if (conversationsRef.current.length > 0 || folders.length > 0) {
      const messageCount = validated.conversations.reduce(
        (sum, c) => sum + c.messages.length,
        0
      );
      setPendingImport({
        fileName: file.name,
        rawData: parsed,
        conversations: validated.conversations.length,
        folders: validated.folders.length,
        messages: messageCount,
      });
      return;
    }

    await executeImport(parsed);
  };

  const cancelPendingImport = () => {
    if (importBusyRef.current) return;
    setPendingImport(null);
  };

  const applyBulkViewUpdates = (
    updates: ReadonlyMap<string, BulkConversationUpdate>
  ) => {
    conversationsRef.current = conversationsRef.current.map(conversation => {
      const update = updates.get(conversation.id);
      return update ? { ...conversation, ...update } : conversation;
    });
    setConversations(previous =>
      previous
        .map(conversation => {
          const update = updates.get(conversation.id);
          return update ? { ...conversation, ...update } : conversation;
        })
        .sort(compareConversations)
    );
  };

  const removeBulkFromView = (ids: ReadonlySet<string>) => {
    conversationsRef.current = conversationsRef.current.filter(
      conversation => !ids.has(conversation.id)
    );
    setConversations(previous =>
      previous.filter(conversation => !ids.has(conversation.id))
    );
    if (activeIdRef.current && ids.has(activeIdRef.current)) {
      activeIdRef.current = null;
      setActiveId(null);
    }
  };

  const openBulkDialog = (mode: "move" | "delete") => {
    if (bulkBusyRef.current || selectedCount === 0) return;
    const next = { mode } as const;
    bulkDialogRef.current = next;
    setBulkDialog(next);
    setBulkFolderId("");
    setOpenMenuId(null);
  };

  const closeBulkDialog = () => {
    if (bulkBusyRef.current) return;
    bulkDialogRef.current = null;
    setBulkDialog(null);
    setBulkFolderId("");
  };

  const finishBulkSelection = (completedIds: readonly string[]) => {
    const completed = new Set(completedIds);
    const remaining = new Set(
      [...selectedIdsRef.current].filter(id => !completed.has(id))
    );
    replaceSelection(remaining);
    if (remaining.size === 0) {
      selectionModeRef.current = false;
      setSelectionMode(false);
    }
  };

  const runBulkAction = async (
    action: BulkConversationAction,
    options: { folderId?: string | null } = {}
  ): Promise<boolean> => {
    // The ref guard closes the double-click window before React renders the
    // disabled toolbar state.
    if (bulkBusyRef.current) return false;

    const ids = [...selectedIdsRef.current].filter(id => {
      const conversation = conversationsRef.current.find(c => c.id === id);
      return conversation && (showArchived ? conversation.archived : !conversation.archived);
    });
    if (ids.length === 0) {
      setNotice("Select at least one visible conversation first.");
      return false;
    }
    if (
      action === "move" &&
      options.folderId &&
      !folders.some(folder => folder.id === options.folderId)
    ) {
      setNotice("That folder no longer exists. Choose another destination.");
      return false;
    }

    const actionLabels: Record<BulkConversationAction, string> = {
      move: "moved",
      archive: "archived",
      restore: "restored",
      pin: "pinned",
      unpin: "unpinned",
      delete: "deleted",
    };
    const showBulkSuccess = (count: number) => {
      showToast(
        `${count} conversation${count === 1 ? "" : "s"} ${actionLabels[action]}`
      );
    };

    bulkBusyRef.current = true;
    setBulkBusy(true);

    try {
      // Existing single-conversation actions already coordinate with an
      // active stream and its per-conversation write queue. Use them for
      // this uncommon case instead of risking a batch snapshot overwrite.
      if (ids.some(id => streamingRef.current.has(id))) {
        const results: boolean[] = [];
        for (const id of ids) {
          const conversation = conversationsRef.current.find(c => c.id === id);
          if (!conversation) {
            results.push(false);
            continue;
          }
          let saved = false;
          switch (action) {
            case "move":
              saved = await moveConversation(conversation, options.folderId ?? null);
              break;
            case "archive":
              saved = await archiveConversation(conversation);
              break;
            case "restore":
              saved = await restoreConversation(conversation, { preserveView: true });
              break;
            case "pin":
            case "unpin":
              saved = await persist({
                ...conversation,
                pinned: action === "pin",
                updatedAt: now(),
              });
              break;
            case "delete":
              saved = await remove(id);
              break;
          }
          results.push(saved);
        }
        const succeededIds = ids.filter((_, index) => results[index]);
        finishBulkSelection(succeededIds);
        const failedCount = ids.length - succeededIds.length;
        if (failedCount === 0) {
          showBulkSuccess(succeededIds.length);
          return true;
        }
        setNotice(
          `Bulk action completed for ${succeededIds.length} conversation${succeededIds.length === 1 ? "" : "s"}; ${failedCount} could not be completed. Your selection was kept for retry.`
        );
        return false;
      }

      if (action === "delete") {
        const previousWrites = ids
          .map(id => persistQueueRef.current.get(id))
          .filter((write): write is Promise<unknown> => write !== undefined);
        // Invalidate first so a late stream completion cannot recreate or
        // overwrite a conversation while the delete transaction is running.
        ids.forEach(invalidateRequest);
        const run = Promise.all(previousWrites)
          .catch(() => undefined)
          .then(() => deleteConversationsBatch(ids));
        ids.forEach(id => persistQueueRef.current.set(id, run));
        try {
          await run;
        } catch {
          setNotice("The selected conversations could not be deleted. Please try again.");
          return false;
        } finally {
          ids.forEach(id => {
            if (persistQueueRef.current.get(id) === run) {
              persistQueueRef.current.delete(id);
            }
          });
        }
        removeBulkFromView(new Set(ids));
        finishBulkSelection(ids);
        showBulkSuccess(ids.length);
        return true;
      }

      const timestamp = now();
      const updates = new Map<string, BulkConversationUpdate>();
      const previous = new Map<string, Conversation>();
      for (const id of ids) {
        const conversation = conversationsRef.current.find(c => c.id === id);
        if (!conversation) continue;
        previous.set(id, conversation);
        const folderId =
          action === "restore"
            ? conversation.folderId && folders.some(folder => folder.id === conversation.folderId)
              ? conversation.folderId
              : null
            : options.folderId ?? null;
        updates.set(
          id,
          getBulkConversationUpdate(conversation, action, {
            folderId,
            updatedAt: timestamp,
          })
        );
      }

      // Update counts and filtering immediately, before the asynchronous
      // transaction. Only metadata is changed; messages remain untouched.
      applyBulkViewUpdates(updates);
      if (
        (action === "archive" || action === "restore") &&
        activeIdRef.current &&
        ids.includes(activeIdRef.current)
      ) {
        activeIdRef.current = null;
        setActiveId(null);
      }

      const previousWrites = ids
        .map(id => persistQueueRef.current.get(id))
        .filter((write): write is Promise<unknown> => write !== undefined);
      let savedCount = 0;
      const run = Promise.all(previousWrites)
        .catch(() => undefined)
        .then(async () => {
          const latest = conversationsRef.current;
          const toSave = ids
            .map(id => {
              const conversation = latest.find(c => c.id === id);
              const update = updates.get(id);
              return conversation && update
                ? { ...conversation, ...update }
                : null;
            })
            .filter((conversation): conversation is Conversation => conversation !== null);
          savedCount = toSave.length;
          await saveConversationsBatch(toSave);
        });
      // Share one queued transaction across every selected ID. A stream that
      // finishes later queues its existing persist() call behind this run.
      ids.forEach(id => persistQueueRef.current.set(id, run));
      try {
        await run;
      } catch {
        const rollback = new Map<string, BulkConversationUpdate>();
        for (const [id, conversation] of previous) {
          const update = updates.get(id);
          if (!update) continue;
          rollback.set(id, {
            ...("folderId" in update ? { folderId: conversation.folderId } : {}),
            ...("archived" in update ? { archived: conversation.archived } : {}),
            ...("pinned" in update ? { pinned: conversation.pinned } : {}),
            ...("updatedAt" in update ? { updatedAt: conversation.updatedAt } : {}),
          });
        }
        applyBulkViewUpdates(rollback);
        setNotice("The bulk change could not be saved. Your previous metadata was restored.");
        return false;
      } finally {
        ids.forEach(id => {
          if (persistQueueRef.current.get(id) === run) {
            persistQueueRef.current.delete(id);
          }
        });
      }

      finishBulkSelection(ids);
      showBulkSuccess(savedCount);
      return true;
    } finally {
      bulkBusyRef.current = false;
      setBulkBusy(false);
    }
  };

  const submitBulkMove = async () => {
    const saved = await runBulkAction("move", {
      folderId: bulkFolderId || null,
    });
    if (saved) closeBulkDialog();
  };

  const confirmBulkDeletion = async () => {
    const saved = await runBulkAction("delete");
    if (saved) closeBulkDialog();
  };

  const activeSearchQuery = showArchived ? archivedQuery : query;
  const isSearchActive = activeSearchQuery.trim().length > 0;
  const lastAssistantId = lastAssistant?.id ?? null;
  const inputLength = input.length;
  const overCharLimit = inputLength > MAX_MESSAGE_CHARS;
  const showCharCounter = inputLength >= CHAR_WARN_THRESHOLD;

  return (
    <div className="app-shell">
      <a href="#message-composer" className="skip-link">
        Skip to message composer
      </a>

      {mobileMenu && (
        <div
          className="mobile-backdrop"
          aria-hidden="true"
          onClick={() => setMobileMenu(false)}
        />
      )}

      <aside
        id="conversation-sidebar"
        aria-label="Conversation navigation"
        className={`sidebar ${
          sidebarOpen ? "expanded" : "collapsed"
        } ${mobileMenu ? "mobile-visible" : ""} ${
          selectionMode || selectedCount > 0 ? "selection-active" : ""
        }`}
      >
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true">
            <span>S</span>
          </div>

          {sidebarOpen && (
            <div className="brand-copy">
              <strong>Shankar<span>GPT</span></strong>
              <small>THINK BEYOND ANSWERS</small>
            </div>
          )}

          <button
            type="button"
            className="icon-button sidebar-toggle"
            aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
            onClick={() => {
              if (window.matchMedia("(max-width: 760px)").matches) {
                // On small screens the top-bar button owns the drawer. Keep
                // the sidebar expanded so closing it cannot strand the user.
                setMobileMenu(false);
              } else {
                setSidebarOpen(!sidebarOpen);
              }
            }}
          >
            <ChevronLeft size={17} />
          </button>
        </div>

        <button type="button" className="new-chat" onClick={newChat}>
          <Plus size={17} />
          {sidebarOpen && <span>New conversation</span>}
          <kbd>⌘ K</kbd>
        </button>

        {sidebarOpen && (
          <div className="sidebar-search-wrap">
            <div className="sidebar-search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                value={activeSearchQuery}
                onChange={e => updateSearch(e.target.value)}
                placeholder={
                  showArchived
                    ? "Search archived chats"
                    : "Search conversations"
                }
                aria-label={
                  showArchived
                    ? "Search archived conversations"
                    : "Search conversations"
                }
              />
              {isSearchActive ? (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="Clear search"
                  title="Clear search"
                  onClick={() => {
                    updateSearch("");
                    searchRef.current?.focus();
                  }}
                >
                  <X size={13} />
                </button>
              ) : (
                <span aria-hidden="true">/</span>
              )}
            </div>

            {(folderCounts.pinned > 0 || quickFilter === "pinned" || isSearchActive) && (
              <div className="search-filters" role="group" aria-label="Conversation filters">
                <button
                  type="button"
                  className={`filter-chip ${quickFilter === "all" ? "active" : ""}`}
                  aria-pressed={quickFilter === "all"}
                  onClick={() => setQuickFilter("all")}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`filter-chip ${quickFilter === "pinned" ? "active" : ""}`}
                  aria-pressed={quickFilter === "pinned"}
                  onClick={() => setQuickFilter(prev => prev === "pinned" ? "all" : "pinned")}
                >
                  <Pin size={11} aria-hidden="true" /> Pinned
                </button>
                {isSearchActive && (
                  <>
                    <span className="filter-divider" aria-hidden="true" />
                    {(
                      [
                        { id: "all", label: "Any" },
                        { id: "user", label: "You" },
                        { id: "assistant", label: "AI" },
                      ] as const
                    ).map(item => (
                      <button
                        key={item.id}
                        type="button"
                        className={`filter-chip ${searchScope === item.id ? "active" : ""}`}
                        aria-pressed={searchScope === item.id}
                        onClick={() => setSearchScope(item.id)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {sidebarOpen && (selectionMode || selectedCount > 0) && (
          <div
            className="bulk-selection-panel"
            aria-busy={bulkBusy}
            data-selection-count={selectedCount}
          >
            <div className="selection-summary" role="status" aria-live="polite">
              <ListChecks size={14} />
              <span>{selectedCount} selected</span>
            </div>
            <div className="selection-controls">
              <button
                type="button"
                disabled={bulkBusy || selectionVisible.length === 0}
                title="Select all visible conversations"
                onClick={selectAllVisible}
              >
                Select all
              </button>
              <button
                type="button"
                disabled={bulkBusy || selectedCount === 0}
                title="Clear selected conversations"
                onClick={clearSelection}
              >
                Clear selection
              </button>
              <button
                type="button"
                aria-label="Exit selection mode"
                title="Exit selection mode"
                disabled={bulkBusy}
                onClick={exitSelection}
              >
                Exit
              </button>
            </div>
            {selectedCount > 0 && (
              <div className="bulk-actions" role="toolbar" aria-label="Bulk conversation actions">
                {!showArchived && (
                  <button
                    type="button"
                    data-bulk-action="move"
                    title="Move selected conversations to a folder"
                    disabled={bulkBusy}
                    onClick={() => openBulkDialog("move")}
                  >
                    <FolderInput size={13} /> Move to folder
                  </button>
                )}
                {showArchived ? (
                  <button
                    type="button"
                    data-bulk-action="restore"
                    title="Restore selected archived conversations"
                    disabled={bulkBusy}
                    onClick={() => void runBulkAction("restore")}
                  >
                    <ArchiveRestore size={13} /> Restore
                  </button>
                ) : (
                  <button
                    type="button"
                    data-bulk-action="archive"
                    title="Archive selected conversations"
                    disabled={bulkBusy}
                    onClick={() => void runBulkAction("archive")}
                  >
                    <Archive size={13} /> Archive
                  </button>
                )}
                {selectedVisible.some(c => !c.pinned) && (
                  <button
                    type="button"
                    data-bulk-action="pin"
                    title="Pin selected conversations"
                    disabled={bulkBusy}
                    onClick={() => void runBulkAction("pin")}
                  >
                    <Pin size={13} /> Pin
                  </button>
                )}
                {selectedVisible.some(c => c.pinned) && (
                  <button
                    type="button"
                    data-bulk-action="unpin"
                    title="Unpin selected conversations"
                    disabled={bulkBusy}
                    onClick={() => void runBulkAction("unpin")}
                  >
                    <PinOff size={13} /> Unpin
                  </button>
                )}
                <button
                  type="button"
                  className="bulk-action-danger"
                  data-bulk-action="delete"
                  title={showArchived ? "Permanently delete selected archived conversations" : "Delete selected conversations"}
                  disabled={bulkBusy}
                  onClick={() => openBulkDialog("delete")}
                >
                  <Trash2 size={13} /> {showArchived ? "Delete permanently" : "Delete"}
                </button>
              </div>
            )}
          </div>
        )}

        {sidebarOpen && (
          <div className="sidebar-scroll">
            <div className="section-label">WORKSPACE</div>

            <button
              type="button"
              className={`nav-item folder-nav-item ${
                !showArchived && activeFolder === "all" ? "active" : ""
              }`}
              aria-current={
                !showArchived && activeFolder === "all" ? "page" : undefined
              }
              onClick={() => selectFolder("all")}
            >
              <MessageSquarePlus size={16} />
              <span>All conversations</span>
              <span className="nav-count">{folderCounts.all}</span>
            </button>

            <button
              type="button"
              className={`nav-item folder-nav-item ${
                !showArchived && activeFolder === "unfiled" ? "active" : ""
              }`}
              aria-current={
                !showArchived && activeFolder === "unfiled" ? "page" : undefined
              }
              onClick={() => selectFolder("unfiled")}
            >
              <FolderOpen size={16} />
              <span>Unfiled</span>
              <span className="nav-count">{folderCounts.unfiled}</span>
            </button>

            <button
              type="button"
              className={`nav-item folder-nav-item ${showArchived ? "active" : ""}`}
              aria-current={showArchived ? "page" : undefined}
              onClick={toggleArchived}
            >
              <Archive size={16} />
              <span>Archived</span>
              <span className="nav-count">{archivedConversations.length}</span>
            </button>

            <div className="section-label folder-section-label">
              <span>FOLDERS</span>
              <button
                type="button"
                className="folder-add-button"
                aria-label="Create folder"
                title="Create folder"
                onClick={openCreateFolder}
              >
                <FolderPlus size={14} />
              </button>
            </div>

            {folders.length === 0 ? (
              <p className="empty-side folder-empty-side">
                No folders yet. Create one to organize conversations.
              </p>
            ) : (
              folders.map(folder => {
                const selected =
                  !showArchived &&
                  typeof activeFolder === "object" &&
                  activeFolder.id === folder.id;
                return (
                  <div
                    className={`folder-line ${selected ? "selected" : ""}`}
                    key={folder.id}
                  >
                    <button
                      type="button"
                      className="folder-open"
                      aria-label={`View folder ${folder.name}`}
                      aria-current={selected ? "page" : undefined}
                      onClick={() => selectFolder({ id: folder.id })}
                    >
                      <FolderIcon size={15} />
                      <span className="folder-name">{folder.name}</span>
                      <span className="nav-count">
                        {folderCounts.byId.get(folder.id) ?? 0}
                      </span>
                    </button>
                    <div className="folder-actions">
                      <button
                        type="button"
                        className="folder-action"
                        aria-label={`Rename folder ${folder.name}`}
                        title="Rename folder"
                        onClick={() => openRenameFolder(folder)}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="folder-action folder-action-danger"
                        aria-label={`Delete folder ${folder.name}`}
                        title="Delete folder"
                        onClick={() => setConfirmFolderDelete(folder)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}

            <div className="section-label recent-label">
              <span>
                {showArchived
                  ? "ARCHIVED"
                  : quickFilter === "pinned"
                    ? "PINNED"
                    : "CONVERSATIONS"}
              </span>
              <button
                type="button"
                className="selection-mode-toggle"
                aria-label={selectionMode ? "Exit selection mode" : "Select conversations"}
                title={selectionMode ? "Exit selection mode" : "Select conversations"}
                onClick={() => selectionMode ? exitSelection() : startSelection()}
              >
                <ListChecks size={12} />
                {selectionMode ? "Done" : "Select"}
              </button>
            </div>

            {!showArchived && (
            <div>
            {visible.length === 0 ? (
              <p className="empty-side" aria-live="polite">
                {query
                  ? "No matching conversations in this view."
                  : quickFilter === "pinned"
                    ? "No pinned conversations here yet."
                    : activeFolder === "all"
                      ? "Your conversations will appear here."
                      : activeFolder === "unfiled"
                        ? "No unfiled conversations."
                        : "This folder is empty. Move a conversation here from its menu."}
              </p>
            ) : (
              visible.map(c => {
                const snippet = isSearchActive
                  ? findMatchSnippet(c, query, searchScope)
                  : null;
                const folderName =
                  activeFolder === "all" && c.folderId
                    ? folderNameMap.get(c.folderId)
                    : undefined;
                const isStreaming = streamingIds.has(c.id);
                return (
                  <div
                    className={`conversation-link ${
                      activeId === c.id ? "selected" : ""
                    } ${c.pinned ? "is-pinned" : ""}`}
                    key={c.id}
                    data-conv-menu={c.id}
                  >
                    {renamingId === c.id ? (
                      <InlineEditForm
                        key={c.id}
                        className="rename-form"
                        initialValue={c.title}
                        label="Conversation title"
                        saveLabel="Save title"
                        cancelLabel="Cancel rename"
                        maxLength={MAX_CONVERSATION_TITLE_LENGTH}
                        onSave={title => commitRename(c, title)}
                        onClose={() => setRenamingId(null)}
                      />
                    ) : (
                      <>
                        <input
                          type="checkbox"
                          className="conversation-checkbox"
                          aria-label={`Select ${c.title}`}
                          data-selection-id={c.id}
                          title="Select conversation"
                          checked={selectedIds.has(c.id)}
                          disabled={bulkBusy}
                          onClick={event => event.stopPropagation()}
                          onChange={() => toggleSelection(c.id)}
                        />
                        <button
                          type="button"
                          className={`conversation-open ${snippet || folderName ? "has-subline" : ""}`}
                          onClick={() => openConversation(c.id)}
                        >
                          {isStreaming ? (
                            <span className="conv-streaming-dot" aria-label="Generating" />
                          ) : c.pinned ? (
                            <Pin size={13} className="conv-pin-icon" aria-label="Pinned" />
                          ) : (
                            <MessageSquarePlus size={14} aria-hidden="true" />
                          )}
                          <span className="conv-copy">
                            <span className="conv-title">
                              <HighlightText text={c.title} query={query} />
                            </span>
                            {snippet ? (
                              <small className="conv-snippet">
                                <b>{snippet.role === "user" ? "You:" : "AI:"}</b>{" "}
                                {snippet.before}
                                <mark className="search-mark">{snippet.match}</mark>
                                {snippet.after}
                              </small>
                            ) : folderName ? (
                              <small className="conv-folder-tag">
                                <FolderIcon size={10} aria-hidden="true" /> {folderName}
                              </small>
                            ) : null}
                          </span>
                        </button>

                        <button
                          type="button"
                          className="more-button"
                          ref={el => {
                            if (el) menuTriggerRefs.current.set(c.id, el);
                            else menuTriggerRefs.current.delete(c.id);
                          }}
                          aria-haspopup="menu"
                          aria-expanded={openMenuId === c.id}
                          aria-label={`Conversation actions for ${c.title}`}
                          onClick={() =>
                            setOpenMenuId(prev => (prev === c.id ? null : c.id))
                          }
                        >
                          <MoreHorizontal size={16} />
                        </button>

                        {openMenuId === c.id && (
                          <div
                            className="conv-menu"
                            role="menu"
                            aria-label={`Actions for ${c.title}`}
                            onKeyDown={menuKeyDown}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              className="conv-menu-item"
                              data-menu-item
                              autoFocus
                              onClick={() => {
                                setOpenMenuId(null);
                                setRenamingId(c.id);
                              }}
                            >
                              <Pencil size={14} /> Rename
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="conv-menu-item"
                              data-menu-item
                              onClick={() => {
                                setOpenMenuId(null);
                                void togglePin(c);
                              }}
                            >
                              {c.pinned ? (
                                <PinOff size={14} />
                              ) : (
                                <Pin size={14} />
                              )}
                              {c.pinned ? "Unpin" : "Pin"}
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="conv-menu-item"
                              data-menu-item
                              onClick={() =>
                                openMoveDialog(latestConversation(c))
                              }
                            >
                              <FolderInput size={14} /> Move to folder
                            </button>
                            {c.folderId && (
                              <button
                                type="button"
                                role="menuitem"
                                className="conv-menu-item"
                                data-menu-item
                                onClick={() => {
                                  setOpenMenuId(null);
                                  void moveConversation(
                                    latestConversation(c),
                                    null
                                  );
                                }}
                              >
                                <FolderOpen size={14} /> Remove from folder
                              </button>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              className="conv-menu-item"
                              data-menu-item
                              onClick={() => {
                                setOpenMenuId(null);
                                exportConversationMarkdown(latestConversation(c));
                              }}
                            >
                              <FileText size={14} /> Export Markdown
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="conv-menu-item"
                              data-menu-item
                              onClick={() => {
                                setOpenMenuId(null);
                                void archiveConversation(latestConversation(c));
                              }}
                            >
                              <Archive size={14} /> Archive
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="conv-menu-item danger"
                              data-menu-item
                              onClick={() => {
                                setOpenMenuId(null);
                                setConfirmDelete(c);
                              }}
                            >
                              <Trash2 size={14} /> Delete
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })
            )}
            </div>
            )}

            {showArchived && (
              archivedVisible.length === 0 ? (
                <p className="empty-side archived-empty" aria-live="polite">
                  {archivedQuery.trim()
                    ? "No matching archived conversations"
                    : quickFilter === "pinned"
                      ? "No pinned archived conversations."
                      : "No archived conversations. Archive a conversation to keep it here."}
                </p>
              ) : (
                archivedVisible.map(c => {
                  const snippet = isSearchActive
                    ? findMatchSnippet(c, archivedQuery, searchScope)
                    : null;
                  return (
                    <div
                      className={`conversation-link archived-conversation ${
                        activeId === c.id ? "selected" : ""
                      }`}
                      key={c.id}
                      data-conv-menu={c.id}
                    >
                      <input
                        type="checkbox"
                        className="conversation-checkbox"
                        aria-label={`Select ${c.title}`}
                        data-selection-id={c.id}
                        title="Select archived conversation"
                        checked={selectedIds.has(c.id)}
                        disabled={bulkBusy}
                        onClick={event => event.stopPropagation()}
                        onChange={() => toggleSelection(c.id)}
                      />
                      <button
                        type="button"
                        className="conversation-open archived-open"
                        onClick={() => openArchivedConversation(c)}
                      >
                        <Archive size={14} aria-hidden="true" />
                        <span className="archived-copy">
                          <span>
                            <HighlightText text={c.title} query={archivedQuery} />
                          </span>
                          {snippet ? (
                            <small className="conv-snippet">
                              <b>{snippet.role === "user" ? "You:" : "AI:"}</b>{" "}
                              {snippet.before}
                              <mark className="search-mark">{snippet.match}</mark>
                              {snippet.after}
                            </small>
                          ) : (
                            <small suppressHydrationWarning>
                              Updated {formatConversationDate(c.updatedAt ?? c.createdAt)}
                            </small>
                          )}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="more-button"
                        ref={el => {
                          if (el) menuTriggerRefs.current.set(c.id, el);
                          else menuTriggerRefs.current.delete(c.id);
                        }}
                        aria-haspopup="menu"
                        aria-expanded={openMenuId === c.id}
                        aria-label={`Archived conversation actions for ${c.title}`}
                        title="Archived conversation actions"
                        onClick={() =>
                          setOpenMenuId(previous =>
                            previous === c.id ? null : c.id
                          )
                        }
                      >
                        <MoreHorizontal size={16} />
                      </button>

                      {openMenuId === c.id && (
                        <div
                          className="conv-menu"
                          role="menu"
                          aria-label={`Archived actions for ${c.title}`}
                          onKeyDown={menuKeyDown}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            className="conv-menu-item"
                            data-menu-item
                            autoFocus
                            onClick={() => {
                              setOpenMenuId(null);
                              void restoreConversation(latestConversation(c));
                            }}
                          >
                            <ArchiveRestore size={14} /> Restore
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="conv-menu-item"
                            data-menu-item
                            onClick={() => {
                              setOpenMenuId(null);
                              exportConversationMarkdown(latestConversation(c));
                            }}
                          >
                            <FileText size={14} /> Export Markdown
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="conv-menu-item danger"
                            data-menu-item
                            onClick={() => {
                              setOpenMenuId(null);
                              setConfirmArchivedDelete(c);
                            }}
                          >
                            <Trash2 size={14} /> Delete permanently
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )
            )}
          </div>
        )}

        <div className="sidebar-bottom">
          <button
            type="button"
            className="nav-item"
            onClick={() => {
              setSettingsOpen(true);
              setMobileMenu(false);
            }}
          >
            <Settings2 size={17} />
            {sidebarOpen && "Settings"}
          </button>

          <div className="local-note">
            {sidebarOpen && (
              <>
                <span className="local-dot" aria-hidden="true" />
                Stored on this device
              </>
            )}
          </div>
        </div>
      </aside>

      <main className="main-panel">

        <header className="topbar">
          <div className="top-left">
            <button
              type="button"
              className="icon-button mobile-menu-button"
              aria-label={mobileMenu ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileMenu}
              aria-controls="conversation-sidebar"
              onClick={() => {
                if (!mobileMenu && !sidebarOpen) setSidebarOpen(true);
                setMobileMenu(value => !value);
              }}
            >
              <Menu size={19} />
            </button>

            <span className="crumb">Workspace</span>
            <span className="crumb-slash" aria-hidden="true">/</span>

            {active && headerRenaming && !activeArchived ? (
              <div className="header-rename-wrap">
                <InlineEditForm
                  key={`header-${active.id}`}
                  className="rename-form header-rename-form"
                  initialValue={active.title}
                  label="Conversation title"
                  saveLabel="Save title"
                  cancelLabel="Cancel rename"
                  maxLength={MAX_CONVERSATION_TITLE_LENGTH}
                  hint=""
                  onSave={title => commitRename(active, title)}
                  onClose={() => setHeaderRenaming(false)}
                />
              </div>
            ) : (
              <span
                className={`crumb-current ${active && !activeArchived ? "editable-title" : ""}`}
                title={active ? active.title : "New conversation"}
                onClick={() => {
                  if (active && !activeArchived) setHeaderRenaming(true);
                }}
              >
                {active ? active.title : "New conversation"}
              </span>
            )}

            {active && (
              <span className="topbar-core" aria-hidden="true">
                <PlasmaCore state={coreState} variant="mini" theme={theme} />
              </span>
            )}
          </div>

          <div className="top-right">
            <div className="model-pill">
              <span className="model-dot" aria-hidden="true" />

              <select
                value={model}
                onChange={e => {
                  const nextModel = e.target.value;
                  if (!isChatMode(nextModel)) return;
                  selectMode(nextModel);
                }}
                aria-label="Choose ShankarGPT response mode"
              >
                {MODEL_OPTIONS.map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>

              <ChevronDown size={13} aria-hidden="true" />
            </div>

            {active && (
              <div className="header-menu-wrap" data-header-menu>
                <button
                  type="button"
                  className="icon-button"
                  aria-haspopup="menu"
                  aria-expanded={headerMenuOpen}
                  aria-label="Conversation options"
                  title="Conversation options"
                  onClick={() => setHeaderMenuOpen(v => !v)}
                >
                  <MoreHorizontal size={18} />
                </button>
                {headerMenuOpen && (
                  <div
                    className="conv-menu header-conv-menu"
                    role="menu"
                    aria-label="Current conversation options"
                    onKeyDown={menuKeyDown}
                  >
                    {!activeArchived && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          className="conv-menu-item"
                          data-menu-item
                          autoFocus
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            setHeaderRenaming(true);
                          }}
                        >
                          <Pencil size={14} /> Rename
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="conv-menu-item"
                          data-menu-item
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            void togglePin(latestConversation(active));
                          }}
                        >
                          {active.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                          {active.pinned ? "Unpin" : "Pin"}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="conv-menu-item"
                          data-menu-item
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            openMoveDialog(latestConversation(active));
                          }}
                        >
                          <FolderInput size={14} /> Move to folder
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="conv-menu-item"
                      data-menu-item
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        exportConversationMarkdown(latestConversation(active));
                      }}
                    >
                      <FileText size={14} /> Export Markdown
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="conv-menu-item"
                      data-menu-item
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        exportConversationJson(latestConversation(active));
                      }}
                    >
                      <Download size={14} /> Export JSON
                    </button>
                    {activeArchived ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="conv-menu-item"
                        data-menu-item
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          void restoreConversation(latestConversation(active));
                        }}
                      >
                        <ArchiveRestore size={14} /> Restore
                      </button>
                    ) : (
                      <button
                        type="button"
                        role="menuitem"
                        className="conv-menu-item"
                        data-menu-item
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          void archiveConversation(latestConversation(active));
                        }}
                      >
                        <Archive size={14} /> Archive
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="conv-menu-item danger"
                      data-menu-item
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        if (activeArchived) setConfirmArchivedDelete(active);
                        else setConfirmDelete(active);
                      }}
                    >
                      <Trash2 size={14} /> {activeArchived ? "Delete permanently" : "Delete"}
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              className="icon-button"
              onClick={() => setThemePref(theme === "dark" ? "light" : "dark")}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            >
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </header>

        {apiConfigured === false && !serviceBannerDismissed && (
          <div className="service-banner" role="status">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              The AI service is currently unavailable. You can still browse,
              organize, and export your saved conversations.
            </span>
            <button
              type="button"
              aria-label="Dismiss service status banner"
              onClick={() => setServiceBannerDismissed(true)}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {activeArchived && active && (
          <div className="archived-banner" role="status">
            <Archive size={15} aria-hidden="true" />
            <span>Archived conversation — restore it to continue.</span>
            <button
              type="button"
              onClick={() => void restoreConversation(active)}
            >
              <ArchiveRestore size={14} /> Restore
            </button>
          </div>
        )}

        <div className="chat-stage">
          <div
            ref={chatScrollRef}
            className={`chat-scroll ${
              active ? "has-chat" : "welcome"
            }`}
            onScroll={e => {
              const el = e.currentTarget;
              const distanceFromBottom =
                el.scrollHeight - el.scrollTop - el.clientHeight;
              stickToBottomRef.current = distanceFromBottom < 150;
              setShowScrollDown(Boolean(active) && distanceFromBottom > 260);
            }}
          >
            {!active ? (
              <div className="welcome-wrap welcome-v2">
                <div className="welcome-brand hero-in">
                  <span className="welcome-brand-mark" aria-hidden="true">
                    S
                  </span>
                  <span className="welcome-brand-name">ShankarGPT</span>
                </div>

                <div
                  className="welcome-orbit hero-in"
                  style={{ animationDelay: "80ms" }}
                  aria-hidden="true"
                >
                  <PlasmaCore state={coreState} variant="hero" theme={theme} />
                </div>

                <div
                  className="welcome-heading hero-in"
                  style={{ animationDelay: "150ms" }}
                >
                  <h1>
                    What can I help
                    <br />
                    you with <em>today?</em>
                  </h1>
                  <p className="welcome-sub">
                    Think beyond answers. Learn something difficult, build
                    something useful, and turn a half-formed thought into your
                    next big idea.
                  </p>
                </div>

                <div
                  className="welcome-modes hero-in"
                  style={{ animationDelay: "200ms" }}
                  role="group"
                  aria-label="Quick response mode selector"
                >
                  {MODEL_OPTIONS.map(option => (
                    <button
                      key={option.value}
                      type="button"
                      className={`welcome-mode-pill ${model === option.value ? "active" : ""}`}
                      aria-pressed={model === option.value}
                      title={option.description}
                      onClick={() => selectMode(option.value)}
                    >
                      {option.shortLabel}
                    </button>
                  ))}
                </div>

                <section
                  className="starter-section hero-in"
                  style={{ animationDelay: "250ms" }}
                  aria-label="Suggested ways to get started"
                >
                  <div className="starter-section-head">
                    <span>GETTING STARTED</span>
                    <span suppressHydrationWarning>{greeting}</span>
                  </div>

                  <div className="starter-grid">
                    {[
                      {
                        label: "01 / LEARN",
                        title: "Learn something new",
                        description: "Break down a complex topic with examples and a quick quiz.",
                        prompt:
                          "Teach me a difficult concept in simple language, using examples and a short quiz to test my understanding.",
                        Icon: BookOpen,
                      },
                      {
                        label: "02 / BUILD",
                        title: "Build a project",
                        description: "Go from idea to practical plan and step-by-step build.",
                        prompt:
                          "Help me build a practical project from scratch. Start with an achievable plan, required tools, and step-by-step instructions.",
                        Icon: Hammer,
                      },
                      {
                        label: "03 / SOLVE",
                        title: "Solve a problem",
                        description: "Decompose tough problems and compare approaches clearly.",
                        prompt:
                          "Help me solve a challenging problem. Break it into smaller parts, compare possible approaches, and explain the solution.",
                        Icon: Compass,
                      },
                      {
                        label: "04 / CREATE",
                        title: "Create something",
                        description: "Brainstorm distinctive ideas, writing, and concepts.",
                        prompt:
                          "Help me create something original. Suggest three distinctive ideas and help me develop the strongest one.",
                        Icon: Sparkles,
                      },
                    ].map(({ label, title, description, prompt, Icon }) => (
                      <button
                        type="button"
                        className="starter-card"
                        key={label}
                        aria-label={`Start: ${title}`}
                        onClick={() => send(prompt)}
                      >
                        <span className="starter-card-icon" aria-hidden="true">
                          <Icon size={18} strokeWidth={1.7} />
                        </span>

                        <span className="starter-card-copy">
                          <small>{label}</small>
                          <strong>{title}</strong>
                          <span>{description}</span>
                        </span>

                        <span className="starter-card-arrow" aria-hidden="true">
                          <ArrowUp size={15} />
                        </span>
                      </button>
                    ))}
                  </div>
                </section>

                <div
                  className="welcome-trust hero-in"
                  style={{ animationDelay: "320ms" }}
                >
                  <span>
                    <Zap size={13} aria-hidden="true" /> Intelligent AI assistance
                  </span>
                  <i aria-hidden="true" />
                  <span>
                    <span className="trust-device-dot" aria-hidden="true" />
                    Conversation history saved on this device
                  </span>
                </div>
              </div>
            ) : (
              <div className="message-list">
                {active.messages.map(m => (
                  <MessageArticle
                    key={m.id}
                    m={m}
                    isCopied={copied === m.id}
                    onCopy={copy}
                    onEditUser={editAndResend}
                    onRegenerate={regenerate}
                    onContinue={continueResponse}
                    isLastAssistant={m.id === lastAssistantId}
                    readOnly={activeArchived}
                  />
                ))}

                <div ref={bottomRef} />
              </div>
            )}
          </div>

          {showScrollDown && (
            <button
              type="button"
              className="scroll-bottom-button"
              aria-label="Scroll to latest message"
              title="Jump to bottom"
              onClick={() => scrollToBottom("smooth")}
            >
              <ArrowDown size={16} />
              <span>{busy ? "Latest" : "Bottom"}</span>
            </button>
          )}
        </div>

        <div className="composer-zone">
          {notice && (
            <div className="notice" role="alert">
              <span>{notice}</span>
              <button
                type="button"
                aria-label="Dismiss notice"
                onClick={() => setNotice("")}
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className={`composer ${overCharLimit ? "is-over-limit" : ""}`}>
            <textarea
              id="message-composer"
              ref={textareaRef}
              value={input}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              onChange={e => {
                setInput(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height =
                  Math.min(e.target.scrollHeight, 180) + "px";
              }}
              onKeyDown={e => {
                // Never send mid-IME-composition (Enter there confirms
                // a candidate, it must not submit the message).
                if (e.nativeEvent.isComposing) return;
                if (sendOnEnter) {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (!overCharLimit) void send();
                  }
                } else if (
                  e.key === "Enter" &&
                  (e.metaKey || e.ctrlKey)
                ) {
                  e.preventDefault();
                  if (!overCharLimit) void send();
                }
              }}
              placeholder={
                activeArchived
                  ? "Restore this conversation to continue"
                  : "Ask ShankarGPT anything…"
              }
              aria-label={
                activeArchived
                  ? "Archived conversation is read-only"
                  : "Message ShankarGPT"
              }
              aria-invalid={overCharLimit}
              disabled={activeArchived}
              rows={1}
            />

            <div className="composer-bottom">
              <div className="composer-hint">
                {activeArchived ? (
                  "Archived conversations are read-only"
                ) : sendOnEnter ? (
                  <>
                    <span>↵</span> send
                    <span>⇧ ↵</span> new line
                  </>
                ) : (
                  <>
                    <span>⌘/Ctrl ↵</span> send
                    <span>↵</span> new line
                  </>
                )}
              </div>

              <div className="composer-controls">
                {showCharCounter && (
                  <span
                    className={`char-counter ${overCharLimit ? "over" : ""}`}
                    aria-live="polite"
                  >
                    {inputLength.toLocaleString()} / {MAX_MESSAGE_CHARS.toLocaleString()}
                  </span>
                )}

                <span className="composer-model">
                  {MODEL_OPTIONS.find(option => option.value === model)?.label}
                </span>

                {busy ? (
                  <button
                    type="button"
                    className="send-button stop-button"
                    onClick={stop}
                    aria-label="Stop generation"
                    title="Stop generation"
                  >
                    <Square size={14} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="send-button"
                    disabled={activeArchived || !input.trim() || overCharLimit}
                    onClick={() => void send()}
                    aria-label="Send message"
                    title="Send message"
                  >
                    <ArrowUp size={18} />
                  </button>
                )}
              </div>
            </div>
          </div>

          <p className="disclaimer">
            ShankarGPT can make mistakes — verify important information.
            Messages are processed by a third-party AI service to generate
            responses.
          </p>
        </div>
      </main>

      {settingsOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) {
              setSettingsOpen(false);
            }
          }}
        >
          <section
            className="settings-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-dialog-title"
            onKeyDown={trapConfirmFocus}
          >
            <div className="settings-head">
              <div>
                <span className="section-label">PREFERENCES</span>
                <h2 id="settings-dialog-title">Settings</h2>
              </div>

              <button
                type="button"
                className="icon-button"
                aria-label="Close settings"
                onClick={() => setSettingsOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="settings-tabs" role="tablist" aria-label="Settings sections">
              {(
                [
                  { id: "appearance", label: "General", Icon: SlidersHorizontal },
                  { id: "ai", label: "AI preferences", Icon: Sparkles },
                  { id: "data", label: "Data & history", Icon: Download },
                  { id: "privacy", label: "Privacy", Icon: Shield },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={settingsTab === id}
                  className={`settings-tab ${settingsTab === id ? "active" : ""}`}
                  onClick={() => setSettingsTab(id)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {settingsTab === "appearance" && (
              <div className="settings-section settings-tab-panel" role="tabpanel">
                <h3>Appearance & composer</h3>

                <div className="setting-row">
                  <div>
                    <strong>Theme</strong>
                    <small>Choose dark, light, or follow your device.</small>
                  </div>

                  <div className="segmented" role="group" aria-label="Theme">
                    <button
                      type="button"
                      className={themePref === "dark" ? "active" : ""}
                      aria-pressed={themePref === "dark"}
                      onClick={() => setThemePref("dark")}
                    >
                      <Moon size={13} /> Dark
                    </button>
                    <button
                      type="button"
                      className={themePref === "light" ? "active" : ""}
                      aria-pressed={themePref === "light"}
                      onClick={() => setThemePref("light")}
                    >
                      <Sun size={13} /> Light
                    </button>
                    <button
                      type="button"
                      className={themePref === "system" ? "active" : ""}
                      aria-pressed={themePref === "system"}
                      onClick={() => setThemePref("system")}
                    >
                      <Monitor size={13} /> System
                    </button>
                  </div>
                </div>

                <div className="setting-row service-row">
                  <div>
                    <strong>Send message with Enter</strong>
                    <small>
                      When off, press Ctrl/⌘ + Enter to send and Enter for a new line.
                    </small>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={sendOnEnter}
                    className={`toggle-switch ${sendOnEnter ? "on" : ""}`}
                    onClick={() => {
                      const next = !sendOnEnter;
                      setSendOnEnter(next);
                      localStorage.setItem(SEND_ON_ENTER_KEY, String(next));
                    }}
                  >
                    <span className="toggle-thumb" />
                  </button>
                </div>

                <div className="setting-row service-row">
                  <div>
                    <strong>Keyboard shortcuts</strong>
                    <small>Navigate quickly without leaving the keyboard.</small>
                  </div>
                  <div className="shortcut-list">
                    <span><kbd>⌘/Ctrl K</kbd> New chat</span>
                    <span><kbd>/</kbd> Search</span>
                    <span><kbd>Esc</kbd> Close menu</span>
                  </div>
                </div>
              </div>
            )}

            {settingsTab === "ai" && (
              <div className="settings-section settings-tab-panel" role="tabpanel">
                <h3>AI preferences</h3>

                <div
                  className="mode-list"
                  role="radiogroup"
                  aria-label="Response mode"
                  onKeyDown={e => {
                    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                    e.preventDefault();
                    const index = MODEL_OPTIONS.findIndex(
                      option => option.value === model
                    );
                    const step = e.key === "ArrowDown" ? 1 : -1;
                    const next =
                      MODEL_OPTIONS[
                        (index + step + MODEL_OPTIONS.length) %
                          MODEL_OPTIONS.length
                      ];
                    selectMode(next.value);
                  }}
                >
                  {MODEL_OPTIONS.map(option => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={model === option.value}
                      className={`mode-option ${
                        model === option.value ? "active" : ""
                      }`}
                      onClick={() => selectMode(option.value)}
                    >
                      <span className="mode-option-copy">
                        <strong>{option.label}</strong>
                        <small>{option.description}</small>
                      </span>
                      <span className="mode-option-check" aria-hidden="true">
                        {model === option.value && <Check size={14} />}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="setting-row service-row">
                  <div>
                    <strong>Service status</strong>
                    <small>
                      {apiConfigured === null
                        ? "Checking the AI service…"
                        : apiConfigured
                          ? "The AI service is ready to respond."
                          : "The AI service is temporarily unavailable."}
                    </small>
                  </div>

                  <span
                    className={`status-pill ${
                      apiConfigured === null
                        ? "pending"
                        : apiConfigured
                          ? "ready"
                          : "not-ready"
                    }`}
                  >
                    {apiConfigured === null
                      ? "Checking"
                      : apiConfigured
                        ? "Ready"
                        : "Unavailable"}
                  </span>
                </div>

                <p className="settings-help">
                  ShankarGPT connects to an external AI service to generate
                  responses. No account is required, and the service key stays on
                  the server.
                </p>
              </div>
            )}

            {settingsTab === "data" && (
              <div className="settings-section settings-tab-panel" role="tabpanel">
                <h3>Local storage overview</h3>
                {storageStats && (
                  <div className="stats-grid" aria-label="Storage statistics">
                    <div className="stat-card">
                      <strong>{storageStats.active}</strong>
                      <span>Active chats</span>
                    </div>
                    <div className="stat-card">
                      <strong>{storageStats.archived}</strong>
                      <span>Archived</span>
                    </div>
                    <div className="stat-card">
                      <strong>{storageStats.folders}</strong>
                      <span>Folders</span>
                    </div>
                    <div className="stat-card">
                      <strong>{storageStats.messages}</strong>
                      <span>Messages</span>
                    </div>
                  </div>
                )}
                {storageStats && (
                  <p className="settings-help stats-foot">
                    Approximate backup size: <strong>{formatBytes(storageStats.approxBytes)}</strong>
                  </p>
                )}

                <h3 className="settings-subhead">Backup & restore</h3>

                <div className="setting-row">
                  <div>
                    <strong>Export all conversations</strong>
                    <small>Download a versioned JSON backup of chats and folders.</small>
                  </div>

                  <button
                    type="button"
                    className="setting-action action-with-icon"
                    onClick={exportData}
                  >
                    <Download size={13} /> Export
                  </button>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>Import conversations</strong>
                    <small>Validate and restore a ShankarGPT version 1 backup.</small>
                  </div>

                  <label className="setting-action file-label action-with-icon">
                    <Upload size={13} /> Import
                    <input
                      ref={importInputRef}
                      type="file"
                      accept="application/json"
                      onChange={e => void importData(e.target.files?.[0])}
                    />
                  </label>
                </div>

                <p className="settings-help">
                  Conversations live in this browser (IndexedDB). They are not
                  uploaded to a separate conversation database. Importing a backup
                  replaces existing local data after you confirm.
                </p>

                <div className="danger-zone-box">
                  <div>
                    <strong>Clear all local data</strong>
                    <small>Permanently remove all chats and folders from this browser.</small>
                  </div>
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => setConfirmDelete("all")}
                  >
                    <Trash2 size={14} />
                    Clear all data
                  </button>
                </div>
              </div>
            )}

            {settingsTab === "privacy" && (
              <div className="settings-section settings-tab-panel" role="tabpanel">
                <h3>Privacy</h3>

                <div className="privacy-list">
                  <div className="privacy-item">
                    <strong>Your conversations</strong>
                    <small>
                      Stored only in this browser. No account, and no separate
                      conversation database. Clearing browser site data deletes
                      your saved history.
                    </small>
                  </div>

                  <div className="privacy-item">
                    <strong>Generating responses</strong>
                    <small>
                      Your messages and recent conversation context are sent to a
                      third-party AI service for processing. Avoid sharing
                      sensitive personal data or credentials.
                    </small>
                  </div>

                  <div className="privacy-item">
                    <strong>Service credentials</strong>
                    <small>
                      The AI service key is stored server-side and is never sent
                      to your browser.
                    </small>
                  </div>

                  <div className="privacy-item">
                    <strong>Current capabilities</strong>
                    <small>
                      Text-based AI conversations with local history, folders,
                      archive, search, and JSON/Markdown exports. Image uploads,
                      document parsing, web search, and speech are not enabled.
                    </small>
                  </div>
                </div>
              </div>
            )}

            <div className="settings-footer">
              ShankarGPT · Created by Shankar Vangaveti · Think beyond answers.
            </div>
          </section>
        </div>
      )}

      {pendingImport && (
        <div
          className="modal-backdrop confirm-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) cancelPendingImport();
          }}
        >
          <section
            className="confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-import-title"
            aria-describedby="confirm-import-desc"
            aria-busy={importBusy}
            onKeyDown={trapConfirmFocus}
          >
            <div className="confirm-icon folder-dialog-icon" aria-hidden="true">
              <Upload size={19} />
            </div>
            <h2 id="confirm-import-title">Replace local data with backup?</h2>
            <p id="confirm-import-desc">
              <strong>{pendingImport.fileName}</strong> contains{" "}
              <strong>{pendingImport.conversations}</strong> conversation
              {pendingImport.conversations === 1 ? "" : "s"},{" "}
              <strong>{pendingImport.messages}</strong> message
              {pendingImport.messages === 1 ? "" : "s"}, and{" "}
              <strong>{pendingImport.folders}</strong> folder
              {pendingImport.folders === 1 ? "" : "s"}. Importing will
              atomically replace your current {conversations.length} local
              conversation{conversations.length === 1 ? "" : "s"} and{" "}
              {folders.length} folder{folders.length === 1 ? "" : "s"}.
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="setting-action confirm-cancel"
                autoFocus
                disabled={importBusy}
                onClick={cancelPendingImport}
              >
                Cancel
              </button>
              <button
                type="button"
                className="folder-save-button"
                disabled={importBusy}
                onClick={() => void executeImport(pendingImport.rawData)}
              >
                <Upload size={14} />
                {importBusy ? "Importing…" : "Replace & import"}
              </button>
            </div>
          </section>
        </div>
      )}

      {bulkDialog && (
        <div
          className={`modal-backdrop ${bulkDialog.mode === "delete" ? "confirm-backdrop" : "folder-backdrop"}`}
          onMouseDown={event => {
            if (event.target === event.currentTarget) closeBulkDialog();
          }}
        >
          {bulkDialog.mode === "move" ? (
            <section
              className="confirm-modal folder-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="bulk-move-title"
              aria-describedby="bulk-move-description"
              aria-busy={bulkBusy}
              onKeyDown={trapConfirmFocus}
            >
              <div className="confirm-icon folder-dialog-icon" aria-hidden="true">
                <FolderInput size={19} />
              </div>
              <h2 id="bulk-move-title">Move {selectedCount} conversations</h2>
              <p id="bulk-move-description">
                Choose a destination for the selected conversations. Choose No
                folder to remove them from their current folders.
              </p>
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitBulkMove();
                }}
              >
                <label className="folder-field-label" htmlFor="bulk-move-folder-destination">
                  Destination
                </label>
                <select
                  id="bulk-move-folder-destination"
                  autoFocus
                  value={bulkFolderId}
                  disabled={bulkBusy}
                  onChange={event => setBulkFolderId(event.target.value)}
                >
                  <option value="">No folder (remove from folders)</option>
                  {folders.map(folder => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </select>
                {folders.length === 0 && (
                  <p className="folder-dialog-help">
                    No folders yet. Choose No folder to remove the selected
                    conversations from their current folders.
                  </p>
                )}
                <div className="confirm-actions">
                  <button
                    type="button"
                    className="setting-action confirm-cancel"
                    disabled={bulkBusy}
                    onClick={closeBulkDialog}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="folder-save-button" disabled={bulkBusy}>
                    <FolderInput size={14} />
                    {bulkBusy ? "Moving…" : `Move ${selectedCount} conversations`}
                  </button>
                </div>
              </form>
            </section>
          ) : (
            <section
              className="confirm-modal"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="bulk-delete-title"
              aria-describedby="bulk-delete-description"
              aria-busy={bulkBusy}
              onKeyDown={trapConfirmFocus}
            >
              <div className="confirm-icon" aria-hidden="true">
                <Trash2 size={19} />
              </div>
              <h2 id="bulk-delete-title">
                Delete {selectedCount} {showArchived ? "archived " : ""}conversation{selectedCount === 1 ? "" : "s"}?
              </h2>
              <p id="bulk-delete-description">
                {selectedCount} selected {showArchived ? "archived " : ""}conversation{selectedCount === 1 ? "" : "s"} and all of
                their messages will be permanently deleted. This cannot be undone.
              </p>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="setting-action confirm-cancel"
                  autoFocus
                  disabled={bulkBusy}
                  onClick={closeBulkDialog}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="confirm-delete"
                  disabled={bulkBusy}
                  onClick={() => void confirmBulkDeletion()}
                >
                  <Trash2 size={14} />
                  {bulkBusy
                    ? "Deleting…"
                    : `Delete ${selectedCount} ${showArchived ? "archived " : ""}conversation${selectedCount === 1 ? "" : "s"}${showArchived ? " permanently" : ""}`}
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {folderDialog && (
        <div
          className="modal-backdrop folder-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) closeFolderDialog();
          }}
        >
          <section
            className="confirm-modal folder-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${folderDialogId}-title`}
            aria-describedby={`${folderDialogId}-description ${folderDialogId}-meta`}
            aria-busy={folderSaving}
            onKeyDown={trapConfirmFocus}
          >
            <div className="confirm-icon folder-dialog-icon" aria-hidden="true">
              {folderDialog.mode === "create" ? (
                <FolderPlus size={19} />
              ) : (
                <Pencil size={18} />
              )}
            </div>
            <h2 id={`${folderDialogId}-title`}>
              {folderDialog.mode === "create"
                ? "Create a folder"
                : "Rename folder"}
            </h2>
            <p id={`${folderDialogId}-description`}>
              {folderDialog.mode === "create"
                ? "Organize conversations without moving or changing their messages."
                : "Choose a new name for this folder. Its conversations stay in place."}
            </p>
            <form
              onSubmit={e => {
                e.preventDefault();
                void submitFolder();
              }}
            >
              <label className="folder-field-label" htmlFor={`${folderDialogId}-name`}>
                Folder name
              </label>
              <input
                id={`${folderDialogId}-name`}
                autoFocus
                value={folderDraft}
                onChange={e => {
                  setFolderDraft(e.target.value);
                  setFolderError("");
                }}
                placeholder="e.g. Research"
                disabled={folderSaving}
                aria-invalid={Boolean(folderError)}
                aria-describedby={`${folderDialogId}-meta`}
              />
              <div className="folder-field-meta" id={`${folderDialogId}-meta`}>
                <span>Up to 40 characters</span>
                {folderError && (
                  <span className="folder-error" role="alert">
                    {folderError}
                  </span>
                )}
              </div>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="setting-action confirm-cancel"
                  disabled={folderSaving}
                  onClick={closeFolderDialog}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="folder-save-button"
                  disabled={folderSaving}
                >
                  <Check size={14} />
                  {folderSaving
                    ? "Saving…"
                    : folderDialog.mode === "create"
                      ? "Create folder"
                      : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {moveDialogId && movingConversation && (
        <div
          className="modal-backdrop folder-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) setMoveDialogId(null);
          }}
        >
          <section
            className="confirm-modal folder-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="move-folder-title"
            aria-describedby="move-folder-description"
            onKeyDown={trapConfirmFocus}
          >
            <div className="confirm-icon folder-dialog-icon" aria-hidden="true">
              <FolderInput size={19} />
            </div>
            <h2 id="move-folder-title">Move to folder</h2>
            <p id="move-folder-description">
              Choose a destination for “{movingConversation.title}”. Choose No
              folder to remove it from its current folder.
            </p>
            <form
              onSubmit={e => {
                e.preventDefault();
                void submitMove();
              }}
            >
              <label className="folder-field-label" htmlFor="move-folder-destination">
                Destination
              </label>
              <select
                id="move-folder-destination"
                autoFocus
                value={moveFolderId}
                onChange={e => setMoveFolderId(e.target.value)}
              >
                <option value="">No folder (All conversations)</option>
                {folders.map(folder => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
              {folders.length === 0 && (
                <p className="folder-dialog-help">
                  No folders yet. Create one from the sidebar, or choose No
                  folder to remove this conversation.
                </p>
              )}
              <div className="confirm-actions">
                <button
                  type="button"
                  className="setting-action confirm-cancel"
                  onClick={() => setMoveDialogId(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="folder-save-button">
                  <FolderInput size={14} /> Move conversation
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {confirmFolderDelete && (
        <div
          className="modal-backdrop confirm-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) setConfirmFolderDelete(null);
          }}
        >
          <section
            className="confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-folder-delete-title"
            aria-describedby="confirm-folder-delete-desc"
            onKeyDown={trapConfirmFocus}
          >
            <div className="confirm-icon" aria-hidden="true">
              <Trash2 size={19} />
            </div>
            <h2 id="confirm-folder-delete-title">Delete this folder?</h2>
            <p id="confirm-folder-delete-desc">
              “{confirmFolderDelete.name}” will be removed. Its conversations
              and messages will be preserved and moved to Unfiled, where they
              remain available in All conversations.
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="setting-action confirm-cancel"
                autoFocus
                onClick={() => setConfirmFolderDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="confirm-delete"
                onClick={() => void confirmFolderDeletion()}
              >
                <Trash2 size={14} /> Delete folder
              </button>
            </div>
          </section>
        </div>
      )}

      {confirmArchivedDelete && (
        <div
          className="modal-backdrop confirm-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) cancelArchivedDelete();
          }}
        >
          <section
            className="confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-archived-delete-title"
            aria-describedby="confirm-archived-delete-desc"
            onKeyDown={trapConfirmFocus}
          >
            <div className="confirm-icon" aria-hidden="true">
              <Trash2 size={19} />
            </div>
            <h2 id="confirm-archived-delete-title">
              Permanently delete archived conversation?
            </h2>
            <p id="confirm-archived-delete-desc">
              “{confirmArchivedDelete.title}” and all of its messages will be
              permanently deleted. This is different from archiving and cannot
              be undone.
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="setting-action confirm-cancel"
                autoFocus
                onClick={cancelArchivedDelete}
              >
                Cancel
              </button>
              <button
                type="button"
                className="confirm-delete"
                onClick={() => void confirmArchivedDeletion()}
              >
                <Trash2 size={14} /> Delete permanently
              </button>
            </div>
          </section>
        </div>
      )}

      {confirmDelete && (
        <div
          className="modal-backdrop confirm-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) cancelDelete();
          }}
        >
          <section
            className="confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-title"
            aria-describedby="confirm-delete-desc"
            onKeyDown={trapConfirmFocus}
          >
            <div className="confirm-icon" aria-hidden="true">
              <Trash2 size={19} />
            </div>
            <h2 id="confirm-delete-title">
              {confirmDelete === "all"
                ? "Delete all local data?"
                : "Delete conversation?"}
            </h2>
            <p id="confirm-delete-desc">
              {confirmDelete === "all"
                ? "All local conversations and folders will be permanently deleted. This action cannot be undone."
                : "This conversation and all its messages will be permanently deleted. This action cannot be undone."}
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="setting-action confirm-cancel"
                autoFocus
                onClick={cancelDelete}
              >
                Cancel
              </button>
              <button
                type="button"
                className="confirm-delete"
                onClick={() => void confirmDeletion()}
              >
                <Trash2 size={14} />
                {confirmDelete === "all"
                  ? "Delete all data"
                  : "Delete conversation"}
              </button>
            </div>
          </section>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          <Check size={14} /> {toast}
        </div>
      )}
    </div>
  );
}
