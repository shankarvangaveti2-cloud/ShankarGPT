import { NextRequest } from "next/server";
import { isZeroCostModeEnabled } from "@/lib/ai/config";
import { SYSTEM_PROMPT } from "@/lib/ai/prompts";
import { selectPersonalContext } from "@/lib/ai/personal-context";
import {
  attributionHeaders,
  attributionJson,
  CATEGORY_DISPLAY_LABELS,
  toCompatModel,
  type AttributionMetadata,
  type ModelConfig,
} from "@/lib/ai/models";
import {
  getProviderAdapter,
  getProviderReadinessSummary,
} from "@/lib/ai/provider-registry";
import { globalQuotaManager } from "@/lib/ai/quota-manager";
import { buildCandidateChain, isRequestedMode } from "@/lib/ai/router";
import { authorizeZeroCostRequest } from "@/lib/ai/zero-cost-guard";
import type { ProviderAttemptTarget, ProviderId } from "@/lib/ai/providers/types";
import {
  chatRequestSchema,
  MAX_REQUEST_BODY_BYTES,
} from "@/lib/security/validation";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Streaming generations legitimately run for minutes on slow-starting
// models; declare the platform allowance explicitly (300s is the
// Hobby maximum and the Pro default) instead of inheriting whatever
// plan default applies. Kept in step with the overall timeout below.
export const maxDuration = 300;

// Timing instrumentation: one structured JSON log line per request
// (event "koppugpt_chat_timing"). It deliberately contains ONLY
// operational metadata - durations, counts, category/model IDs,
// statuses, error names. Never API keys, prompts, or message contents.
function logChatTiming(fields: Record<string, unknown>) {
  try {
    console.info(
      JSON.stringify({
        event: "koppugpt_chat_timing",
        at: new Date().toISOString(),
        ...fields,
      })
    );
  } catch {
    // Logging must never break a chat request.
  }
}

// Upstream timeouts are PHASED, because the two waits fail differently:
// - Awaiting response headers: provider queueing / cold start happens
//   here (production evidence: ~104s to headers on GLM while Qwen on
//   the identical code path responded in ~2s). This budget is generous
//   (180s) so a slow-starting endpoint is not killed by us at 120s.
// - Streaming: once bytes flow, silence means a stalled stream; the
//   idle budget (120s, re-armed per chunk) applies.
// - Overall: hard cap regardless of activity, aligned with the
//   platform maxDuration above (300s). One overall deadline spans ALL
//   attempts of a request (including an Auto fallback): a fallback
//   never extends it.
// All three can be overridden per-deployment (and in tests) via
// environment; invalid/non-positive values fall back to defaults.
function timeoutFromEnv(
  names: readonly string[],
  fallback: number
): number {
  for (const name of names) {
    const parsed = Number(process.env[name]);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }
  return fallback;
}

const UPSTREAM_HEADERS_TIMEOUT_MS = timeoutFromEnv(
  [
    "SHANKARGPT_UPSTREAM_HEADERS_TIMEOUT_MS",
    "KOPPUGPT_UPSTREAM_HEADERS_TIMEOUT_MS",
  ],
  180_000
);
const UPSTREAM_IDLE_TIMEOUT_MS = timeoutFromEnv(
  [
    "SHANKARGPT_UPSTREAM_IDLE_TIMEOUT_MS",
    "KOPPUGPT_UPSTREAM_IDLE_TIMEOUT_MS",
  ],
  120_000
);
const UPSTREAM_OVERALL_TIMEOUT_MS = timeoutFromEnv(
  [
    "SHANKARGPT_UPSTREAM_OVERALL_TIMEOUT_MS",
    "KOPPUGPT_UPSTREAM_OVERALL_TIMEOUT_MS",
  ],
  300_000
);

// Auto-mode first-visible-content budget override (ms). When set, it
// replaces the per-model budget (ModelConfig.firstContentBudgetMs -
// currently only GLM-5.3-Flash, whose production first content took
// ~112s). Unset/invalid = per-model budgets only. Manual mode never
// uses a first-content budget: an explicit model choice keeps the
// generous phased timeouts above.
const AUTO_FIRST_CONTENT_TIMEOUT_MS = (() => {
  const raw =
    process.env.SHANKARGPT_AUTO_FIRST_CONTENT_TIMEOUT_MS ??
    process.env.KOPPUGPT_AUTO_FIRST_CONTENT_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : undefined;
})();

// Early-streaming policy. The default path buffers upstream bytes until
// the first VISIBLE content so Auto's single pre-content fallback can
// still discard a reasoning-only/failed attempt. That safety has a cost:
// the browser receives response headers only when visible content
// exists. For an explicit manual model choice there is no fallback to
// protect, so the response can be committed as soon as upstream headers
// arrive and chunks forwarded immediately. Operators may also opt in to
// early streaming for Auto ("all") - which sacrifices the pre-content
// fallback - or restore the original behaviour everywhere ("off").
//   SHANKARGPT_EARLY_STREAM / KOPPUGPT_EARLY_STREAM=off|manual|all (default: manual)
const EARLY_STREAM = (() => {
  const value = (
    process.env.SHANKARGPT_EARLY_STREAM ??
    process.env.KOPPUGPT_EARLY_STREAM ??
    "manual"
  )
    .trim()
    .toLowerCase();
  return value === "all" || value === "off" ? value : "manual";
})();

// Hard cap on bytes buffered while waiting for first visible content.
// Reasoning-only streams can be long; 512KB bounds pre-content memory
// per request. Exceeding it before visible content is treated like a
// first-content budget exhaustion (Manual mode commits and streams).
const PRE_CONTENT_MAX_BYTES = 512 * 1024;

type BodyReadResult =
  | { ok: true; text: string }
  | { ok: false; tooLarge: true };

/**
 * Read the request body with a hard byte cap, enforced while streaming
 * the body in (not just via the Content-Length header, which clients
 * can omit or lie about).
 */
async function readBodyWithLimit(
  request: NextRequest,
  maxBytes: number
): Promise<BodyReadResult> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, tooLarge: true };
  }

  if (!request.body) return { ok: true, text: "" };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, tooLarge: true };
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder().decode(merged) };
}

export async function POST(request: NextRequest) {
  const receivedAt = Date.now();
  const overallDeadlineAt = receivedAt + UPSTREAM_OVERALL_TIMEOUT_MS;

  // Phase timings (ms, all measured from request receipt unless noted).
  // They separate APPLICATION overhead from PROVIDER latency so the
  // two can never be confused in the logs: backendOverheadMs is the time
  // from request receipt to the first upstream fetch starting, while
  // upstreamResponseMs/firstChunkMs/firstContentMs are provider-side.
  const phaseTimings: Record<string, number> = {};
  // First byte enqueued downstream (undefined until the stream starts
  // forwarding). Declared up front because logTiming() is also called on
  // early-exit paths that precede the streaming section.
  let firstForwardedMs: number | undefined;
  let firstFetchStartMs: number | undefined;

  // Per-IP rate limiting first, so abusive traffic is shed before any
  // body parsing or upstream work. Redis-backed (shared across
  // serverless instances) when Upstash credentials are configured;
  // per-instance in-memory otherwise. See lib/security/rate-limit.ts.
  const rateLimitStartedAt = Date.now();
  const rate = await checkRateLimit(getClientIp(request.headers));
  phaseTimings.rateLimitMs = Date.now() - rateLimitStartedAt;
  if (!rate.success) {
    logChatTiming({
      outcome: "rate_limited",
      backend: rate.backend,
      retryAfterSeconds: rate.retryAfterSeconds,
      ...phaseTimings,
    });
    return Response.json(
      {
        error:
          "Too many requests. Please wait a moment and try again.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  if (!isZeroCostModeEnabled()) {
    return Response.json(
      {
        error:
          "No eligible free AI provider is currently available. Please try again later.",
      },
      { status: 503 }
    );
  }

  const readiness = getProviderReadinessSummary();
  const hasReadyFreeProvider =
    readiness.gemini.ready ||
    readiness.groq.ready ||
    readiness.openrouter.ready;
  if (!hasReadyFreeProvider) {
    return Response.json(
      {
        error:
          "No eligible free AI provider is currently available. Please try again later.",
      },
      { status: 503 }
    );
  }

  const bodyReadStartedAt = Date.now();
  const bodyResult = await readBodyWithLimit(
    request,
    MAX_REQUEST_BODY_BYTES
  );
  phaseTimings.bodyReadMs = Date.now() - bodyReadStartedAt;
  if (!bodyResult.ok) {
    logChatTiming({ outcome: "body_too_large", ...phaseTimings });
    return Response.json(
      { error: "Request body is too large." },
      { status: 413 }
    );
  }

  const parseStartedAt = Date.now();
  let payload: unknown;
  try {
    payload = JSON.parse(bodyResult.text);
  } catch {
    return Response.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return Response.json(
      { error: "Invalid request body." },
      { status: 400 }
    );
  }

  const body = payload as Record<string, unknown>;

  const parsed = chatRequestSchema.safeParse({
    messages: body.messages,
  });

  if (!parsed.success) {
    return Response.json(
      { error: "Invalid message payload or message too long." },
      { status: 400 }
    );
  }
  // JSON parse + schema validation (request-processing overhead).
  phaseTimings.parseMs = Date.now() - parseStartedAt;

  // Resolve the requested mode on the server. The client sends a mode
  // ("auto" or an allowlisted category); the verified free provider/model
  // chain is resolved here from lib/ai/router.ts and lib/ai/model-registry.ts.
  // An unknown/missing mode or a client-supplied raw model ID is rejected
  // outright. Multi-provider zero-cost fallback strictly runs before any
  // visible content is committed downstream.
  const routeStartedAt = Date.now();
  const rawRequestedMode =
    typeof body.model === "string" ? body.model.trim().toLowerCase() : "";
  if (!isRequestedMode(rawRequestedMode)) {
    return Response.json(
      { error: "Please choose a response mode and try again." },
      { status: 400 }
    );
  }

  const { decision, candidates } = buildCandidateChain(
    rawRequestedMode,
    parsed.data.messages
  );
  phaseTimings.routeMs = Date.now() - routeStartedAt;

  const requestedMode = decision.requestedMode;
  // Early-stream policy for THIS request (see EARLY_STREAM above):
  // manual choices commit as soon as upstream headers arrive; Auto keeps
  // the pre-content pull so pre-content fallback stays safe unless the
  // operator explicitly opted in with KOPPUGPT_EARLY_STREAM=all.
  const earlyCommit =
    EARLY_STREAM === "all" ||
    (EARLY_STREAM === "manual" && requestedMode !== "auto");
  const autoRouted = decision.autoRouted;
  const routeReason = decision.reason;

  let activeTarget: ProviderAttemptTarget = candidates[0];
  let selectedModel: ModelConfig = toCompatModel(activeTarget.model);
  const category = decision.category;
  let fallbackUsed = false;
  let fallbackFromModelId: string | undefined;
  let firstAttemptedOrExhaustedModelId: string | undefined;
  let firstAttemptedOrExhaustedProvider: ProviderId | undefined;
  const attemptedModelIds: string[] = [];
  let reservedProvider: ProviderId | null = null;
  // First-content budget applied to the current attempt (Auto only).
  let attemptFirstContentBudgetMs: number | null = null;

  const releaseReservedSlot = () => {
    if (reservedProvider) {
      globalQuotaManager.release(reservedProvider);
      reservedProvider = null;
    }
  };

  const attributionMeta = (): AttributionMetadata => ({
    modelId: selectedModel.id,
    modelName: CATEGORY_DISPLAY_LABELS[category] ?? selectedModel.name,
    requestedMode,
    category,
    autoRouted,
    fallbackUsed,
    fallbackFromModelId,
  });
  const headersNow = () => attributionHeaders(attributionMeta());
  const jsonMeta = () => attributionJson(attributionMeta());

  // Relevance-selected personal context (lib/ai/personal-context.ts):
  // injected as its own system message only when the latest user turn
  // is about Shankar Vangaveti, so unrelated requests carry no
  // personal context and model routing/performance are unaffected.
  const contextStartedAt = Date.now();
  const personalContext = selectPersonalContext(parsed.data.messages);
  phaseTimings.contextMs = Date.now() - contextStartedAt;
  const systemMessages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...(personalContext
      ? [{ role: "system", content: personalContext }]
      : []),
  ];

  const inputChars = parsed.data.messages.reduce(
    (sum, message) => sum + message.content.length,
    0
  );

  // One controller per upstream attempt (a fallback attempt needs a
  // fresh, un-aborted signal). `controller` always refers to the
  // in-flight attempt.
  let controller = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let overallTimer: ReturnType<typeof setTimeout> | undefined;
  let firstContentTimer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let clientCancelled = false;
  // Which wait a timeout fired in, for logs/diagnosis:
  // "awaiting_response" (no headers yet), "awaiting_first_content"
  // (Auto budget, pre-content), or "streaming".
  let upstreamPhase: "awaiting_response" | "streaming" =
    "awaiting_response";
  let timeoutPhase: string | undefined;
  let timeoutKind:
    | "headers"
    | "idle"
    | "overall"
    | "first_content"
    | undefined;

  // Client disconnect before/during the upstream fetch (Stop button,
  // navigation, tab close): abort whichever attempt is in flight so no
  // tokens are burned on a response nobody will read.
  try {
    request.signal.addEventListener(
      "abort",
      () => {
        clientCancelled = true;
        controller.abort();
      },
      { once: true }
    );
  } catch {
    // Some runtimes/tests expose no signal; the stream cancel() path
    // below still handles mid-stream disconnects.
  }

  const clearFirstContentTimer = () => {
    if (firstContentTimer) clearTimeout(firstContentTimer);
    firstContentTimer = undefined;
  };

  const clearTimers = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (overallTimer) clearTimeout(overallTimer);
    idleTimer = undefined;
    overallTimer = undefined;
    clearFirstContentTimer();
  };

  const armPhaseTimer = (ms: number, kind: "headers" | "idle") => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      timeoutPhase = upstreamPhase;
      timeoutKind = kind;
      controller.abort();
    }, ms);
    idleTimer.unref?.();
  };

  const armFirstContentTimer = (ms: number) => {
    clearFirstContentTimer();
    firstContentTimer = setTimeout(() => {
      timedOut = true;
      timeoutPhase = "awaiting_first_content";
      timeoutKind = "first_content";
      controller.abort();
    }, ms);
    firstContentTimer.unref?.();
  };

  overallTimer = setTimeout(() => {
    timedOut = true;
    timeoutPhase = upstreamPhase;
    timeoutKind = "overall";
    controller.abort();
  }, UPSTREAM_OVERALL_TIMEOUT_MS);
  overallTimer.unref?.();

  // Exactly one timing log line per resolved request (including when
  // the Auto fallback fires: attemptedModelIds/fallbackUsed describe
  // both attempts, modelId is the final resolved model).
  let timingLogged = false;
  const logTiming = (
    outcome: string,
    extra: Record<string, unknown> = {}
  ) => {
    if (timingLogged) return;
    timingLogged = true;
    logChatTiming({
      outcome,
      provider: selectedModel.provider,
      zeroCostVerified: true,
      requestedMode,
      category,
      autoRouted,
      ...(routeReason ? { routeReason } : {}),
      fallbackUsed,
      ...(fallbackFromModelId ? { fallbackFromModelId } : {}),
      attemptedModelIds: [...attemptedModelIds],
      ...(attemptFirstContentBudgetMs !== null
        ? { autoFirstContentBudgetMs: attemptFirstContentBudgetMs }
        : {}),
      modelId: selectedModel.id,
      resolvedModelId: selectedModel.id,
      thinkingEffort: activeTarget.thinkingEffort,
      inputMessageCount: parsed.data.messages.length,
      inputChars,
      totalMs: Date.now() - receivedAt,
      ...phaseTimings,
      ...(firstFetchStartMs !== undefined
        ? { backendOverheadMs: firstFetchStartMs - receivedAt }
        : {}),
      ...(firstForwardedMs !== undefined
        ? { firstByteForwardedMs: firstForwardedMs }
        : {}),
      ...(earlyCommit ? { earlyStream: true } : {}),
      ...extra,
    });
  };

  // Keep fallback attribution in headers, response metadata and logs.
  // Error copy shown in the chat stays product-neutral and never names
  // upstream providers, model IDs, or internal infrastructure.
  const fallbackDisclosure = () =>
    fallbackUsed ? " A retry was already attempted." : "";

  // --- SSE tap (shared by the pre-content pull and the stream) -----
  // Observation-only: bytes are proxied to the client unchanged,
  // while frames are peeked at to detect the first *visible* content
  // (delta.content) and to measure/count output. Reasoning deltas
  // are activity, but never visible content and never sufficient to
  // commit to an attempt.
  let tapDecoder = new TextDecoder();
  let tapBuffer = "";
  let firstChunkMs: number | undefined;
  let firstContentMs: number | undefined;
  let outputContentChars = 0;
  let outputContentChunks = 0;
  let reasoningChunks = 0;
  let completionTokens: number | undefined;
  let promptTokens: number | undefined;
  let reportedModelId: string | undefined;

  const resetTap = () => {
    tapDecoder = new TextDecoder();
    tapBuffer = "";
    firstChunkMs = undefined;
    firstContentMs = undefined;
    outputContentChars = 0;
    outputContentChunks = 0;
    reasoningChunks = 0;
    completionTokens = undefined;
    promptTokens = undefined;
    reportedModelId = undefined;
  };

  const tapText = (text: string) => {
    tapBuffer += text;
    const lines = tapBuffer.split(/\r?\n/);
    tapBuffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;

      try {
        const event = JSON.parse(data);
        const delta = event?.choices?.[0]?.delta;
        const content =
          typeof delta?.content === "string" ? delta.content : "";

        if (content) {
          outputContentChunks += 1;
          outputContentChars += content.length;
          if (firstContentMs === undefined) {
            firstContentMs = Date.now() - receivedAt;
          }
        }
        if (
          (typeof delta?.reasoning_content === "string" &&
            delta.reasoning_content) ||
          (typeof delta?.reasoning === "string" && delta.reasoning)
        ) {
          reasoningChunks += 1;
        }
        if (typeof event?.usage?.completion_tokens === "number") {
          completionTokens = event.usage.completion_tokens;
        }
        if (typeof event?.usage?.prompt_tokens === "number") {
          promptTokens = event.usage.prompt_tokens;
        }
        if (typeof event?.model === "string" && event.model.trim()) {
          reportedModelId = event.model.trim();
        }
      } catch {
        // Malformed frame: proxied untouched, simply not measured.
      }
    }
  };

  type PullOutcome =
    | { kind: "visible"; buffered: Uint8Array[]; ended: boolean }
    | { kind: "ended_no_visible"; buffered: Uint8Array[]; ended: true }
    | { kind: "buffer_cap"; buffered: Uint8Array[]; ended: false }
    | {
        kind: "error";
        buffered: Uint8Array[];
        ended: false;
        error: unknown;
        retryable: boolean;
      };

  // Read upstream chunks (preserving exact bytes/order) until the
  // first visible content, stream end, buffer cap, or failure. The
  // caller decides: commit (forward buffered bytes, then stream), or
  // in Auto discard + one fallback. Nothing reaches the client here.
  async function pullPreContent(
    reader: ReadableStreamDefaultReader<Uint8Array>
  ): Promise<PullOutcome> {
    const buffered: Uint8Array[] = [];
    let bufferedBytes = 0;
    armPhaseTimer(UPSTREAM_IDLE_TIMEOUT_MS, "idle");
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          tapText(tapDecoder.decode());
          if (outputContentChunks > 0) {
            return { kind: "visible", buffered, ended: true };
          }
          return { kind: "ended_no_visible", buffered, ended: true };
        }
        if (firstChunkMs === undefined) {
          firstChunkMs = Date.now() - receivedAt;
        }
        buffered.push(value);
        bufferedBytes += value.byteLength;
        tapText(tapDecoder.decode(value, { stream: true }));
        if (outputContentChunks > 0) {
          return { kind: "visible", buffered, ended: false };
        }
        if (bufferedBytes > PRE_CONTENT_MAX_BYTES) {
          return { kind: "buffer_cap", buffered, ended: false };
        }
        armPhaseTimer(UPSTREAM_IDLE_TIMEOUT_MS, "idle");
      }
    } catch (error) {
      return {
        kind: "error",
        buffered,
        ended: false,
        error,
        // Overall-deadline and client-cancel aborts are never retried;
        // headers/idle/first-content timeouts and connect failures
        // before visible content are.
        retryable: !clientCancelled && timeoutKind !== "overall",
      };
    }
  }

  const sleepWithAbort = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });

  const hasNextReadyCandidate = (fromIdx: number) => {
    for (let i = fromIdx; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const nextAdapter = getProviderAdapter(candidate.model.provider);
      if (
        nextAdapter.isEnabled() &&
        nextAdapter.hasApiKey() &&
        candidate.model.available &&
        candidate.model.pricing.verifiedFreeTier
      ) {
        return true;
      }
    }
    return false;
  };

  try {
    let upstream: Response | undefined;
    let upstreamResponseMs = 0;
    let activeReader:
      | ReadableStreamDefaultReader<Uint8Array>
      | undefined;
    let commitBuffered: Uint8Array[] = [];
    let commitEnded = false;
    let committed = false;

    let hasQuotaExhaustion = false;
    let hasTimeout = false;
    let hasConnectOrUpstreamError = false;
    const authBlockedProviders = new Set<ProviderId>();
    let lastStatus: number | undefined;
    let lastErrorName: string | undefined;

    for (let candidateIdx = 0; candidateIdx < candidates.length; candidateIdx += 1) {
      const target = candidates[candidateIdx];
      if (authBlockedProviders.has(target.model.provider)) {
        continue;
      }
      const adapter = getProviderAdapter(target.model.provider);
      let transientRetriesLeft = 1;

      while (true) {
        if (clientCancelled) {
          throw new DOMException("Aborted", "AbortError");
        }

        const remainingOverallMs = overallDeadlineAt - Date.now();
        if (remainingOverallMs <= 0) {
          timedOut = true;
          timeoutKind = "overall";
          timeoutPhase = upstreamPhase;
          throw new DOMException("Timed out", "AbortError");
        }

        const auth = await authorizeZeroCostRequest({
          provider: target.model.provider,
          model: target.model,
          requestedMaxTokens: target.model.defaultMaxTokens,
          quotaManager: globalQuotaManager,
        });

        if (!auth.allowed) {
          if (auth.code === "PROVIDER_AUTH_UNAVAILABLE") {
            authBlockedProviders.add(target.model.provider);
            if (!firstAttemptedOrExhaustedModelId) {
              firstAttemptedOrExhaustedModelId = target.model.id;
              firstAttemptedOrExhaustedProvider = target.model.provider;
            }
          } else if (
            auth.code === "QUOTA_EXHAUSTED" &&
            !authBlockedProviders.has(target.model.provider)
          ) {
            hasQuotaExhaustion = true;
            if (!firstAttemptedOrExhaustedModelId) {
              firstAttemptedOrExhaustedModelId = target.model.id;
              firstAttemptedOrExhaustedProvider = target.model.provider;
            }
          }
          break;
        }

        reservedProvider = target.model.provider;
        activeTarget = target;
        selectedModel = toCompatModel(target.model);
        if (!firstAttemptedOrExhaustedModelId) {
          firstAttemptedOrExhaustedModelId = target.model.id;
          firstAttemptedOrExhaustedProvider = target.model.provider;
        } else if (
          firstAttemptedOrExhaustedModelId !== target.model.id ||
          (firstAttemptedOrExhaustedProvider !== undefined &&
            firstAttemptedOrExhaustedProvider !== target.model.provider)
        ) {
          fallbackUsed = true;
          fallbackFromModelId = firstAttemptedOrExhaustedModelId;
        }

        attemptedModelIds.push(`${target.model.provider}:${target.model.id}`);
        upstreamPhase = "awaiting_response";
        timedOut = false;
        timeoutPhase = undefined;
        timeoutKind = undefined;
        controller = new AbortController();
        if (clientCancelled) controller.abort();
        armPhaseTimer(
          Math.min(UPSTREAM_HEADERS_TIMEOUT_MS, remainingOverallMs),
          "headers"
        );

        attemptFirstContentBudgetMs =
          !earlyCommit && requestedMode === "auto"
            ? (AUTO_FIRST_CONTENT_TIMEOUT_MS ??
              selectedModel.firstContentBudgetMs ??
              null)
            : null;
        if (attemptFirstContentBudgetMs !== null) {
          const remainingNow = Math.max(0, overallDeadlineAt - Date.now());
          armFirstContentTimer(
            Math.min(attemptFirstContentBudgetMs, remainingNow)
          );
        }

        const fetchStartedAt = Date.now();
        if (firstFetchStartMs === undefined) firstFetchStartMs = fetchStartedAt;
        let fetchError: unknown;
        try {
          upstream = await adapter.sendChatStream({
            model: target.model,
            messages: [...systemMessages, ...parsed.data.messages],
            thinkingEffort: target.thinkingEffort,
            maxTokens: target.model.defaultMaxTokens,
            signal: controller.signal,
          });
        } catch (error) {
          fetchError = error;
        }

        if (fetchError) {
          releaseReservedSlot();
          clearFirstContentTimer();
          await globalQuotaManager.markError(target.model.provider);
          lastErrorName =
            fetchError instanceof Error ? fetchError.name : "connect_error";

          if (clientCancelled || timeoutKind === "overall") {
            throw fetchError;
          }

          if (
            timedOut &&
            (timeoutKind === "headers" || timeoutKind === "first_content")
          ) {
            hasTimeout = true;
            console.error(
              "Provider upstream timed out before response:",
              target.model.provider,
              target.model.id,
              timeoutKind
            );
            break;
          }

          hasConnectOrUpstreamError = true;
          if (
            transientRetriesLeft > 0 &&
            Date.now() + 4000 < overallDeadlineAt
          ) {
            transientRetriesLeft -= 1;
            const backoffMs = 200 + Math.floor(Math.random() * 150);
            try {
              await sleepWithAbort(backoffMs, request.signal);
            } catch {
              throw fetchError;
            }
            continue;
          }

          console.error(
            "Provider upstream connect failed:",
            target.model.provider,
            target.model.id
          );
          break;
        }

        upstreamResponseMs = Date.now() - fetchStartedAt;
        upstreamPhase = "streaming";

        if (!upstream!.ok) {
          const status = upstream!.status;
          lastStatus = status;
          const retryAfterHeader = Number(upstream!.headers.get("retry-after"));
          const errorBody = await upstream!.text().catch(() => "");
          releaseReservedSlot();
          clearFirstContentTimer();

          // Log status + size only (never echo request/response body or keys).
          console.error(
            "Provider upstream error:",
            target.model.provider,
            status,
            `bodyBytes=${errorBody.length}`
          );

          if (status === 429) {
            hasQuotaExhaustion = true;
            const cooldownSeconds =
              Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
                ? Math.min(300, Math.max(5, Math.ceil(retryAfterHeader)))
                : 60;
            await globalQuotaManager.markExhausted(
              target.model.provider,
              cooldownSeconds
            );
            break;
          }

          if (status === 401 || status === 402 || status === 403) {
            authBlockedProviders.add(target.model.provider);
            await globalQuotaManager.markAuthBlocked(target.model.provider, 300);
            break;
          }

          if (status === 404) {
            hasConnectOrUpstreamError = true;
            await globalQuotaManager.markError(target.model.provider);
            break;
          }

          if (status >= 500 || status === 408) {
            hasConnectOrUpstreamError = true;
            await globalQuotaManager.markError(target.model.provider);
            if (
              transientRetriesLeft > 0 &&
              Date.now() + 4000 < overallDeadlineAt &&
              !clientCancelled
            ) {
              transientRetriesLeft -= 1;
              const backoffMs = 220 + Math.floor(Math.random() * 150);
              await sleepWithAbort(backoffMs, request.signal).catch(
                () => undefined
              );
              if (clientCancelled) break;
              continue;
            }
            break;
          }

          hasConnectOrUpstreamError = true;
          await globalQuotaManager.markError(target.model.provider);
          break;
        }

        if (!upstream!.body) {
          releaseReservedSlot();
          clearFirstContentTimer();
          hasConnectOrUpstreamError = true;
          await globalQuotaManager.markError(target.model.provider);
          console.error(
            "Provider returned empty response body:",
            target.model.provider,
            target.model.id
          );
          break;
        }

        if (earlyCommit) {
          activeReader = upstream!.body.getReader();
          commitBuffered = [];
          commitEnded = false;
          committed = true;
          break;
        }

        activeReader = upstream!.body.getReader();
        const pull = await pullPreContent(activeReader);
        clearFirstContentTimer();

        if (pull.kind === "visible") {
          commitBuffered = pull.buffered;
          commitEnded = pull.ended;
          committed = true;
          break;
        }

        if (pull.kind === "ended_no_visible") {
          if (hasNextReadyCandidate(candidateIdx + 1)) {
            console.error(
              "Provider stream ended before visible content (failing over):",
              target.model.provider,
              target.model.id
            );
            controller.abort();
            releaseReservedSlot();
            resetTap();
            hasConnectOrUpstreamError = true;
            break;
          }
          commitBuffered = pull.buffered;
          commitEnded = true;
          committed = true;
          break;
        }

        if (pull.kind === "buffer_cap") {
          if (hasNextReadyCandidate(candidateIdx + 1)) {
            console.error(
              "Pre-content buffer cap exceeded before visible content (failing over):",
              target.model.provider,
              target.model.id
            );
            controller.abort();
            releaseReservedSlot();
            resetTap();
            hasConnectOrUpstreamError = true;
            break;
          }
          commitBuffered = pull.buffered;
          commitEnded = false;
          committed = true;
          break;
        }

        // pull.kind === "error"
        releaseReservedSlot();
        await globalQuotaManager.markError(target.model.provider);
        lastErrorName =
          pull.error instanceof Error ? pull.error.name : "stream_error";

        if (clientCancelled || timeoutKind === "overall") {
          throw pull.error;
        }
        if (timedOut) {
          hasTimeout = true;
        } else {
          hasConnectOrUpstreamError = true;
        }
        resetTap();
        break;
      }

      if (committed) break;
    }

    if (!committed) {
      clearTimers();
      releaseReservedSlot();

      if (hasQuotaExhaustion || lastStatus === 429) {
        logTiming("quota_exhausted", {
          ...(lastStatus !== undefined ? { upstreamStatus: lastStatus } : {}),
          upstreamResponseMs,
        });
        return Response.json(
          {
            error:
              "The free AI allowance for this provider is temporarily exhausted." +
              fallbackDisclosure(),
            ...jsonMeta(),
          },
          { status: 429, headers: headersNow() }
        );
      }

      if (hasTimeout) {
        logTiming("timeout", {
          ...(lastStatus !== undefined ? { upstreamStatus: lastStatus } : {}),
          upstreamResponseMs,
          timeoutPhase,
          timeoutKind,
          ...(lastErrorName ? { errorName: lastErrorName } : {}),
        });
        return Response.json(
          {
            error:
              "Unable to generate a response. Please try again." +
              fallbackDisclosure(),
            ...jsonMeta(),
          },
          { status: 504, headers: headersNow() }
        );
      }

      if (lastStatus === 404) {
        logTiming("upstream_error", {
          upstreamStatus: 404,
          upstreamResponseMs,
        });
        return Response.json(
          {
            error: "This model is temporarily unavailable." + fallbackDisclosure(),
            ...jsonMeta(),
          },
          { status: 503, headers: headersNow() }
        );
      }

      if (
        !hasConnectOrUpstreamError ||
        lastStatus === 401 ||
        lastStatus === 402 ||
        lastStatus === 403
      ) {
        logTiming("unavailable", {
          ...(lastStatus !== undefined ? { upstreamStatus: lastStatus } : {}),
          upstreamResponseMs,
        });
        return Response.json(
          {
            error:
              "No eligible free AI provider is currently available. Please try again later.",
            ...jsonMeta(),
          },
          { status: 503, headers: headersNow() }
        );
      }

      logTiming("upstream_error", {
        ...(lastStatus !== undefined ? { upstreamStatus: lastStatus } : {}),
        upstreamResponseMs,
        ...(lastErrorName ? { errorName: lastErrorName } : {}),
      });
      return Response.json(
        {
          error:
            "Unable to generate a response. Please try again." +
            fallbackDisclosure(),
          ...jsonMeta(),
        },
        { status: 502, headers: headersNow() }
      );
    }

    const streamTimingFields = () => ({
      upstreamStatus: upstream!.status,
      upstreamResponseMs,
      ...(firstChunkMs !== undefined ? { firstChunkMs } : {}),
      ...(firstContentMs !== undefined ? { firstContentMs } : {}),
      outputContentChars,
      outputContentChunks,
      reasoningChunks,
      ...(completionTokens !== undefined ? { completionTokens } : {}),
      ...(promptTokens !== undefined ? { promptTokens } : {}),
      ...(reportedModelId !== undefined ? { reportedModelId } : {}),
      ...(timeoutPhase !== undefined ? { timeoutPhase } : {}),
    });

    const reader = activeReader!;
    const stream = new ReadableStream({
      async start(destination) {
        // First byte delivered downstream, measured from request receipt.
        // Recorded once, on the first enqueue, for every path (buffered
        // pre-content or immediate early streaming).
        const enqueue = (chunk: Uint8Array) => {
          if (firstForwardedMs === undefined) {
            firstForwardedMs = Date.now() - receivedAt;
          }
          destination.enqueue(chunk);
        };

        // Forward the exact buffered bytes first (order preserved),
        // then continue streaming the same upstream reader.
        for (const chunk of commitBuffered) {
          enqueue(chunk);
        }

        if (commitEnded) {
          void globalQuotaManager
            .recordUsage(selectedModel.provider, {
              promptTokens,
              completionTokens,
            })
            .catch(() => undefined);
          logTiming("success", streamTimingFields());
          destination.close();
          clearTimers();
          releaseReservedSlot();
          try {
            reader.releaseLock();
          } catch {
            // Reader already released by the pull loop's completion.
          }
          return;
        }

        armPhaseTimer(UPSTREAM_IDLE_TIMEOUT_MS, "idle");

        try {
          for (;;) {
            const { done, value } = await reader.read();

            if (done) break;

            if (firstChunkMs === undefined) {
              firstChunkMs = Date.now() - receivedAt;
            }
            armPhaseTimer(UPSTREAM_IDLE_TIMEOUT_MS, "idle");
            tapText(tapDecoder.decode(value, { stream: true }));
            enqueue(value);
          }

          tapText(tapDecoder.decode());
          void globalQuotaManager
            .recordUsage(selectedModel.provider, {
              promptTokens,
              completionTokens,
            })
            .catch(() => undefined);
          logTiming("success", streamTimingFields());
          destination.close();
        } catch (error) {
          logTiming(
            clientCancelled
              ? "client_cancelled"
              : timedOut
                ? "timeout"
                : "upstream_error",
            {
              ...streamTimingFields(),
              errorName:
                error instanceof Error ? error.name : "unknown_error",
            }
          );
          destination.error(error);
        } finally {
          clearTimers();
          releaseReservedSlot();
          try {
            reader.releaseLock();
          } catch {
            // Reader lock already released.
          }
        }
      },

      cancel() {
        // Client went away (Stop button / navigation): abort the
        // upstream request immediately so no tokens are wasted.
        clientCancelled = true;
        controller.abort();
        reader.cancel().catch(() => undefined);
        clearTimers();
        releaseReservedSlot();
        logTiming("client_cancelled", streamTimingFields());
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        // Final server-resolved mode/model attribution headers.
        ...headersNow(),
      },
    });
  } catch (error) {
    clearTimers();
    releaseReservedSlot();

    if (clientCancelled) {
      logTiming("client_cancelled", {
        timeoutPhase,
        errorName:
          error instanceof Error ? error.name : "unknown_error",
      });
      return Response.json(
        {
          error: "Request cancelled." + fallbackDisclosure(),
          ...jsonMeta(),
        },
        { status: 499, headers: headersNow() }
      );
    }

    if (error instanceof Error && error.name === "AbortError") {
      logTiming("timeout", {
        timedOut,
        timeoutPhase,
        timeoutKind,
        errorName: error.name,
      });
      return Response.json(
        {
          error:
            "Unable to generate a response. Please try again." +
            fallbackDisclosure(),
          ...jsonMeta(),
        },
        { status: 504, headers: headersNow() }
      );
    }

    logTiming("connect_error", {
      errorName: error instanceof Error ? error.name : "unknown_error",
    });
    return Response.json(
      {
        error:
          "No eligible free AI provider is currently available. Please try again later." +
          fallbackDisclosure(),
        ...jsonMeta(),
      },
      { status: 502, headers: headersNow() }
    );
  }
}
