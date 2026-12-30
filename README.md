# ShankarGPT — Think beyond answers

A local-first AI assistant powered by a strict **₹0 zero-cost, multi-provider server-side inference router**. No user login, no Supabase, no Firebase, and no external conversation database.

**Product & Privacy Notes:** ShankarGPT keeps the UI strictly provider-neutral — no upstream provider name, raw API model ID, or server credential detail is displayed in ordinary chat messages, and the assistant never names the model that served a reply. The five user-facing modes are **Shankar Auto**, **Shankar Reasoning**, **Shankar Coding**, **Shankar General**, and **Shankar Fast**. Existing user data is untouched by design: IndexedDB (`koppugpt-local`), localStorage keys (`koppugpt-theme`, `koppugpt-model`), and legacy compatibility variables keep their existing storage keys. Version-1 export files import normally, and new exports download as `shankargpt-export.json`.

---

## Requirements
- **Node.js 20.9+** (Node 22 recommended; tests use `--experimental-strip-types`)
- **At least one free-tier server-side API key** (zero billing required):
  - **Google AI Studio (`GEMINI_API_KEY`)** — Free Tier project (without Google Cloud Billing attached)
  - **Groq (`GROQ_API_KEY`)** — Free Plan organization
  - **OpenRouter (`OPENROUTER_API_KEY`)** — `:free` endpoints only (`provider.allow_fallbacks: false`)

---

## Multi-Provider Zero-Cost Architecture

Requests from `app/page.tsx` post only `{ model, messages }` to [`POST /api/chat`](app/api/chat/route.ts), which executes a layered server-side pipeline under `lib/ai/`:

- **`lib/ai/config.ts`**: Server-only environment flags (`SHANKARGPT_ZERO_COST_MODE=true` fail-closed default, `ENABLE_GEMINI`, `ENABLE_GROQ`, `ENABLE_OPENROUTER`, `ENABLE_NVIDIA_BACKUP=false`) and SSRF-safe endpoint validation (`resolveSafeProviderBaseUrl` permitting only official HTTPS provider hosts or explicit loopback URLs for local tests).
- **`lib/ai/model-registry.ts`**: Verified model catalog (`VERIFIED_MODEL_REGISTRY`) recording exact IDs, verified `$0/$0` pricing, context windows, output token ceilings, conservative free-tier quotas, and `mapThinkingEffortParams()` translation.
- **`lib/ai/router.ts`**: Deterministic intent classifier (`classifyAutoRequest`) and priority-ordered candidate fallback chains (`CATEGORY_PROVIDER_CHAINS`) for each mode.
- **`lib/ai/zero-cost-guard.ts`**: Mandatory fail-closed authorization gate (`authorizeZeroCostRequest`) validating 9 conditions before every primary or fallback outbound request (global zero-cost mode, provider enabled, server API key, safe HTTPS/loopback endpoint, allowlisted & available model, OpenRouter `:free` suffix invariant, `$0` prompt/completion pricing, zero paid add-ons/grounding, token ceiling, free account tier, and quota reservation).
- **`lib/ai/quota-manager.ts`**: Conservative per-provider quota tracker enforcing `RPM`, `RPD`, `TPM`, `TPD`, `maxConcurrent`, `markExhausted` (429 quota cooldowns), and `markAuthBlocked` (401/402/403 auth cooldowns kept separate from `429`). Uses atomic Upstash Redis Lua enforcement when `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` are set, with per-instance in-memory fallback.
- **`lib/ai/providers/`**: Dedicated OpenAI-compatible SSE adapters for `gemini.ts`, `groq.ts`, `openrouter.ts`, and preserved disabled backup `nvidia.ts` (`provider-registry.ts`).
- **`lib/ai/models.ts`**: Compatibility facade exposing primary mode metadata, response attribution headers, and benchmark candidates.

---

## Verified Modes & Model Routing

Models were verified on `2026-12-30` against Google AI Studio docs, Groq Free Plan rate limits, and the live OpenRouter `/api/v1/models` catalog:

| Mode | Default Thinking Effort | Output Ceiling | Primary Provider & Model | Verified Free-Tier Fallbacks |
|---|---|---|---|---|
| **Shankar Auto** (default) | Per routed category | Per category | Deterministic classifier (`classifyAutoRequest`) | Same category chain |
| **Shankar Reasoning** | `MAXIMUM` | `8192` | `gemini` — `gemini-helium` | `groq:openai/gpt-oss-120b` → `openrouter:nvidia/nemotron-3-ultra-550b-a55b:free` |
| **Shankar Coding** | `HIGH` | `8192` | `groq` — `openai/gpt-oss-120b` | `groq:qwen/qwen3.8-27b` → `gemini:gemini-helium` → `openrouter:z-ai/glm-5.3:free` |
| **Shankar General** | `MEDIUM` | `4096` | `gemini` — `gemini-helium` | `gemini:gemini-3.8-flash` → `openrouter:google/gemma-4-31b-it:free` → `openrouter:z-ai/glm-5.3:free` → `groq:openai/gpt-oss-120b` |
| **Shankar Fast** | `LOW` | `2048` | `groq` — `openai/gpt-oss-20b` | `gemini:gemini-3.5-flash-lite` → `openrouter:nvidia/nemotron-3.5-lightning:free` |

Paid models (such as `gemini-4-carbon`, `gemini-4-neon`, dynamic `openrouter/free`, and trial-tier NVIDIA NIM backup models) are marked unavailable and rejected by `authorizeZeroCostRequest` under `SHANKARGPT_ZERO_COST_MODE=true`.

### Thinking-Effort Translation (`mapThinkingEffortParams`)
- **Gemini `gemini-helium`**: `reasoning_effort` (`minimal` / `medium` / `high` / `xhigh`), Search/Maps grounding disabled.
- **Gemini `gemini-3.8-flash` & `gemini-3.5-flash-lite`**: `reasoning_effort` (`low` / `medium` / `high`).
- **Groq `openai/gpt-oss-120b` & `20b`**: `reasoning_effort` (`low` / `medium` / `high`) + `include_reasoning: false`.
- **Groq `qwen/qwen3.8-27b`**: `reasoning_effort` (`none` / `medium` / `high`) + `reasoning_format: "hidden"`.
- **OpenRouter `:free`**: `reasoning: { effort, exclude: true }` (or toggle `{ enabled, exclude: true }` where `reasoning_effort` is unsupported) + `provider: { allow_fallbacks: false }`.

---

## Run Locally

1. Clone the repository and install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and add one or more free-tier keys (never commit `.env.local`):

   ```env
   SHANKARGPT_ZERO_COST_MODE=true
   GEMINI_API_KEY=your_gemini_key_here
   GROQ_API_KEY=your_groq_key_here
   OPENROUTER_API_KEY=your_openrouter_key_here
   ENABLE_NVIDIA_BACKUP=false
   ```

3. Start the development server:

   ```bash
   npm run dev
   ```

4. Open `http://localhost:3000` (check `GET /api/health` for non-secret readiness booleans).

### Key Environment Variables (Server-Side Only)

| Variable | Default | Purpose |
|---|---|---|
| `SHANKARGPT_ZERO_COST_MODE` | `true` | Fail-closed ₹0 protection gate; refuses non-free/unverified models |
| `GEMINI_API_KEY` | — | Google AI Studio Free Tier key |
| `GROQ_API_KEY` | — | Groq Free Plan key |
| `OPENROUTER_API_KEY` | — | OpenRouter key (`:free` models only) |
| `NVIDIA_API_KEY` | — | Optional backup key (not used when `ENABLE_NVIDIA_BACKUP=false`) |
| `ENABLE_GEMINI` / `ENABLE_GROQ` / `ENABLE_OPENROUTER` | `true` | Per-provider enable switches |
| `ENABLE_NVIDIA_BACKUP` | `false` | Keeps legacy NVIDIA adapter disabled by default |
| `GEMINI_ACCOUNT_TIER` / `GROQ_ACCOUNT_TIER` / `OPENROUTER_ACCOUNT_TIER` | `free` (implicit) | Fails closed if explicitly set to a non-free tier |
| `SHANKARGPT_<PROVIDER>_RPM_LIMIT` / `_RPD_LIMIT` / `_TPM_LIMIT` / `_TPD_LIMIT` / `_MAX_CONCURRENT` | Conservative defaults | Override per-provider quota ceilings |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | — | Shared Redis rate limiting & quota enforcement across Vercel instances |

See [`.env.example`](.env.example) for the complete documented variable list including optional allowlisted model overrides, phased timeouts, and `KOPPUGPT_EARLY_STREAM`.

---

## Streaming, Failover & Error Handling

- **Pre-content failover safety:** Fallback across providers/models happens **strictly before the first visible content token commits** (`Auto` buffers reasoning-only chunks up to `512 KB`). Once visible content begins streaming, partial outputs from different providers are never concatenated.
- **Transient retries vs. provider switches:** A `5xx` or connect failure runs at most one short jittered retry (`~200–370 ms`) on the same candidate before failing over. Retrying the *same* model does not mark `fallbackUsed=true`. HTTP `429` marks only that provider exhausted (`markExhausted`) and fails over immediately to the next provider; HTTP `401/402/403` calls `markAuthBlocked` and returns `503` (never false `429`) if all providers fail.
- **Phased timeouts & cancellation:** `180 s` headers timeout, `120 s` idle stream timeout, `300 s` overall request deadline, and immediate `AbortController` cleanup when the client stops generation.
- **Structured timing logs:** `koppugpt_chat_timing` emits operational timing & telemetry (`provider`, `zeroCostVerified`, `modelId`, `thinkingEffort`, phase timings) without logging prompts, upstream error bodies, or API keys.

---

## Production Checks & Benchmarking

```bash
npm run typecheck                 # TypeScript verification (tsc --noEmit)
npm run lint                      # ESLint check
npm test                          # Unit tests (router, zero-cost guard, quota manager, adapters, storage, sandbox)
npm run build                     # Next.js production build
npm run test:e2e                  # End-to-end API suite against mock upstreams (requires npm run build)
npm run benchmark -- --dry-run    # Validate multi-provider benchmark plan (no network calls)
```

Live benchmarking via [`scripts/benchmark-models.mjs`](scripts/benchmark-models.mjs) uses the same Docker-sandboxed execution ([`scripts/benchmark-sandbox.mjs`](scripts/benchmark-sandbox.mjs)) and runs only against verified free candidates whose provider key is set in the environment.

---

## Free-Tier Limitations & Operational Notes
- **Account-level tiers:** Free-tier limits apply at the provider account/project level (`Groq Free Plan` caps models such as `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, and `openai/gpt-oss-20b` at `10 RPM / 100 RPD / 8K TPM / 200K TPD`; OpenRouter `:free` keys without paid credits cap at `50 RPD`; Gemini Free Tier omits Google Search/Maps grounding). Conservative defaults in `lib/ai/model-registry.ts` stay below these thresholds.
- **Multi-instance deployments on Vercel:** Without Upstash Redis (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`), both IP rate limits and provider quotas run per serverless instance in memory and reset on cold starts.
- **Browser storage & capabilities:** Conversations live locally in IndexedDB (not encrypted, not synced server-side), while messages and relevance-filtered personal context are transmitted to the active third-party AI provider when generating replies. Document parsing, image uploads, web search, and speech are not implemented.

---

## Vercel Deployment
1. Import this repository into Vercel and keep **Zero-Cost Mode** enabled (`SHANKARGPT_ZERO_COST_MODE=true`).
2. Add `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `ENABLE_GEMINI=true`, `ENABLE_GROQ=true`, `ENABLE_OPENROUTER=true`, and `ENABLE_NVIDIA_BACKUP=false` in **Project Settings → Environment Variables** (never `NEXT_PUBLIC_*`).
3. Configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for shared cross-instance IP rate limiting and `RPM/RPD/TPM/TPD` quota protection.
4. Redeploy and verify `GET /api/health` returns `"zeroCostMode": true` and `"configured": true`.
