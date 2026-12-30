import { getProviderQuotaConfig } from "./config.ts";
import type { ProviderId, ProviderQuotaLimits } from "./providers/types.ts";

export interface QuotaCheckResult {
  allowed: boolean;
  reason?:
    | "provider_auth_blocked"
    | "provider_quota_cooldown"
    | "provider_concurrency_limit"
    | "provider_rpm_limit"
    | "provider_rpd_limit"
    | "provider_tpm_limit"
    | "provider_tpd_limit";
  retryAfterSeconds?: number;
  backend: "upstash" | "memory";
}

export interface ProviderQuotaSnapshot {
  provider: ProviderId;
  rpmCount: number;
  rpmLimit: number;
  rpdCount: number;
  rpdLimit: number;
  concurrentCount: number;
  maxConcurrent: number;
  tokensMinute: number;
  tokensToday: number;
  errorCount: number;
  requestCount: number;
  exhaustedUntil?: number;
  authBlockedUntil?: number;
  backend: "upstash" | "memory";
}

type ProviderCounters = {
  minuteWindowStart: number;
  minuteRequests: number;
  minuteTokens: number;
  dayKey: string;
  dayRequests: number;
  dayTokens: number;
  concurrent: number;
  totalRequests: number;
  totalErrors: number;
  exhaustedUntil: number;
  authBlockedUntil: number;
};

export type RedisClientLike = {
  incr(key: string): Promise<number>;
  decr?(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  incrby(key: string, increment: number): Promise<number>;
  get<T = string | number | null>(key: string): Promise<T>;
  set(key: string, value: string | number, opts?: { ex?: number }): Promise<unknown>;
  eval?<T = unknown>(
    script: string,
    keys: string[],
    args: Array<string | number>
  ): Promise<T>;
};

const REDIS_ACQUIRE_LUA = `
local authUntil = tonumber(redis.call("GET", KEYS[1]) or "0") or 0
local nowMs = tonumber(ARGV[1])
if authUntil > nowMs then
  return { "DENY_AUTH", tostring(authUntil) }
end

local exhaustUntil = tonumber(redis.call("GET", KEYS[2]) or "0") or 0
if exhaustUntil > nowMs then
  return { "DENY_EXHAUSTED", tostring(exhaustUntil) }
end

local tpmLimit = tonumber(ARGV[4])
if tpmLimit > 0 then
  local tpm = tonumber(redis.call("GET", KEYS[3]) or "0") or 0
  if tpm >= tpmLimit then
    return { "DENY_TPM", tostring(tpm) }
  end
end

local tpdLimit = tonumber(ARGV[5])
if tpdLimit > 0 then
  local tpd = tonumber(redis.call("GET", KEYS[4]) or "0") or 0
  if tpd >= tpdLimit then
    return { "DENY_TPD", tostring(tpd) }
  end
end

local rpmLimit = tonumber(ARGV[2])
local rpm = tonumber(redis.call("GET", KEYS[5]) or "0") or 0
if rpm >= rpmLimit then
  return { "DENY_RPM", tostring(rpm) }
end

local rpdLimit = tonumber(ARGV[3])
local rpd = tonumber(redis.call("GET", KEYS[6]) or "0") or 0
if rpd >= rpdLimit then
  return { "DENY_RPD", tostring(rpd) }
end

local newRpm = redis.call("INCR", KEYS[5])
if newRpm == 1 then
  redis.call("EXPIRE", KEYS[5], tonumber(ARGV[6]))
end

local newRpd = redis.call("INCR", KEYS[6])
if newRpd == 1 then
  redis.call("EXPIRE", KEYS[6], tonumber(ARGV[7]))
end

return { "OK", tostring(newRpm), tostring(newRpd) }
`;

let redisClientPromise: Promise<RedisClientLike | null> | undefined;

async function getRedisClient(): Promise<RedisClientLike | null> {
  if (!redisClientPromise) {
    redisClientPromise = (async () => {
      const url =
        process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
      const token =
        process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
      if (!url || !token) return null;
      try {
        const { Redis } = await import("@upstash/redis");
        return new Redis({ url, token }) as unknown as RedisClientLike;
      } catch {
        return null;
      }
    })();
  }
  return redisClientPromise;
}

function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function secondsUntilNextMinute(nowMs: number): number {
  return Math.max(1, 60 - Math.floor((nowMs % 60_000) / 1000));
}

function secondsUntilUtcMidnight(nowMs: number): number {
  const date = new Date(nowMs);
  const tomorrow = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() + 1
  );
  return Math.max(1, Math.ceil((tomorrow - nowMs) / 1000));
}

export class QuotaManager {
  private readonly counters = new Map<ProviderId, ProviderCounters>();
  private readonly useRedis: boolean;
  private readonly customRedisClient?: RedisClientLike | null;

  constructor(options?: {
    useRedis?: boolean;
    redisClient?: RedisClientLike | null;
  }) {
    this.useRedis = options?.useRedis ?? true;
    this.customRedisClient = options?.redisClient;
  }

  private async resolveRedis(): Promise<RedisClientLike | null> {
    if (!this.useRedis) return null;
    if (this.customRedisClient !== undefined) return this.customRedisClient;
    return getRedisClient();
  }

  private getMemoryCounter(provider: ProviderId, nowMs: number): ProviderCounters {
    const dayKey = utcDayKey(nowMs);
    let entry = this.counters.get(provider);
    if (!entry) {
      entry = {
        minuteWindowStart: nowMs,
        minuteRequests: 0,
        minuteTokens: 0,
        dayKey,
        dayRequests: 0,
        dayTokens: 0,
        concurrent: 0,
        totalRequests: 0,
        totalErrors: 0,
        exhaustedUntil: 0,
        authBlockedUntil: 0,
      };
      this.counters.set(provider, entry);
    }

    if (nowMs - entry.minuteWindowStart >= 60_000) {
      entry.minuteWindowStart = nowMs;
      entry.minuteRequests = 0;
      entry.minuteTokens = 0;
    }
    if (entry.dayKey !== dayKey) {
      entry.dayKey = dayKey;
      entry.dayRequests = 0;
      entry.dayTokens = 0;
    }
    return entry;
  }

  /**
   * Pre-flight quota reservation for a provider attempt.
   * Uses Upstash Redis when configured (across Vercel serverless instances)
   * with equivalent auth-block, cooldown, RPM, RPD, TPM, and TPD enforcement.
   */
  async acquire(
    provider: ProviderId,
    defaults: ProviderQuotaLimits
  ): Promise<QuotaCheckResult> {
    const limits = getProviderQuotaConfig(provider, defaults);
    const nowMs = Date.now();
    const entry = this.getMemoryCounter(provider, nowMs);

    if (entry.authBlockedUntil > nowMs) {
      return {
        allowed: false,
        reason: "provider_auth_blocked",
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((entry.authBlockedUntil - nowMs) / 1000)
        ),
        backend: "memory",
      };
    }

    if (entry.exhaustedUntil > nowMs) {
      return {
        allowed: false,
        reason: "provider_quota_cooldown",
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((entry.exhaustedUntil - nowMs) / 1000)
        ),
        backend: "memory",
      };
    }

    if (entry.concurrent >= limits.maxConcurrent) {
      return {
        allowed: false,
        reason: "provider_concurrency_limit",
        retryAfterSeconds: 2,
        backend: "memory",
      };
    }

    const redis = await this.resolveRedis();
    if (redis) {
      try {
        const minuteBucket = Math.floor(nowMs / 60_000);
        const day = utcDayKey(nowMs);
        const authKey = `shankargpt:quota:${provider}:auth_blocked`;
        const exhaustKey = `shankargpt:quota:${provider}:exhausted`;
        const tpmKey = `shankargpt:quota:${provider}:tpm:${minuteBucket}`;
        const tpdKey = `shankargpt:quota:${provider}:tpd:${day}`;
        const rpmKey = `shankargpt:quota:${provider}:rpm:${minuteBucket}`;
        const rpdKey = `shankargpt:quota:${provider}:rpd:${day}`;

        if (typeof redis.eval === "function") {
          const evalResult = await redis.eval<Array<string | number>>(
            REDIS_ACQUIRE_LUA,
            [authKey, exhaustKey, tpmKey, tpdKey, rpmKey, rpdKey],
            [
              nowMs,
              limits.rpm,
              limits.rpd,
              limits.tpm ?? 0,
              limits.tpd ?? 0,
              70,
              90_000,
            ]
          );
          const tag = String(evalResult?.[0] ?? "");
          if (tag === "DENY_AUTH") {
            const until = Number(evalResult?.[1]);
            return {
              allowed: false,
              reason: "provider_auth_blocked",
              retryAfterSeconds: Math.max(
                1,
                Math.ceil(((Number.isFinite(until) ? until : nowMs + 60_000) - nowMs) / 1000)
              ),
              backend: "upstash",
            };
          }
          if (tag === "DENY_EXHAUSTED") {
            const until = Number(evalResult?.[1]);
            return {
              allowed: false,
              reason: "provider_quota_cooldown",
              retryAfterSeconds: Math.max(
                1,
                Math.ceil(((Number.isFinite(until) ? until : nowMs + 60_000) - nowMs) / 1000)
              ),
              backend: "upstash",
            };
          }
          if (tag === "DENY_TPM") {
            return {
              allowed: false,
              reason: "provider_tpm_limit",
              retryAfterSeconds: secondsUntilNextMinute(nowMs),
              backend: "upstash",
            };
          }
          if (tag === "DENY_TPD") {
            return {
              allowed: false,
              reason: "provider_tpd_limit",
              retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
              backend: "upstash",
            };
          }
          if (tag === "DENY_RPM") {
            return {
              allowed: false,
              reason: "provider_rpm_limit",
              retryAfterSeconds: secondsUntilNextMinute(nowMs),
              backend: "upstash",
            };
          }
          if (tag === "DENY_RPD") {
            return {
              allowed: false,
              reason: "provider_rpd_limit",
              retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
              backend: "upstash",
            };
          }
          if (tag === "OK") {
            const rpmCount = Number(evalResult?.[1]) || 1;
            const rpdCount = Number(evalResult?.[2]) || 1;
            entry.concurrent += 1;
            entry.totalRequests += 1;
            entry.minuteRequests = Math.max(entry.minuteRequests + 1, rpmCount);
            entry.dayRequests = Math.max(entry.dayRequests + 1, rpdCount);
            return { allowed: true, backend: "upstash" };
          }
        } else {
          const [authRaw, exhaustedRaw, tpmRaw, tpdRaw] = await Promise.all([
            redis.get<string | number | null>(authKey),
            redis.get<string | number | null>(exhaustKey),
            limits.tpm ? redis.get<string | number | null>(tpmKey) : Promise.resolve(null),
            limits.tpd ? redis.get<string | number | null>(tpdKey) : Promise.resolve(null),
          ]);

          const authUntil = Number(authRaw);
          if (Number.isFinite(authUntil) && authUntil > nowMs) {
            return {
              allowed: false,
              reason: "provider_auth_blocked",
              retryAfterSeconds: Math.max(1, Math.ceil((authUntil - nowMs) / 1000)),
              backend: "upstash",
            };
          }

          const exhaustedUntil = Number(exhaustedRaw);
          if (Number.isFinite(exhaustedUntil) && exhaustedUntil > nowMs) {
            return {
              allowed: false,
              reason: "provider_quota_cooldown",
              retryAfterSeconds: Math.max(1, Math.ceil((exhaustedUntil - nowMs) / 1000)),
              backend: "upstash",
            };
          }

          if (limits.tpm && Number(tpmRaw ?? 0) >= limits.tpm) {
            return {
              allowed: false,
              reason: "provider_tpm_limit",
              retryAfterSeconds: secondsUntilNextMinute(nowMs),
              backend: "upstash",
            };
          }

          if (limits.tpd && Number(tpdRaw ?? 0) >= limits.tpd) {
            return {
              allowed: false,
              reason: "provider_tpd_limit",
              retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
              backend: "upstash",
            };
          }

          const rpmCount = await redis.incr(rpmKey);
          if (rpmCount === 1) await redis.expire(rpmKey, 70);
          if (rpmCount > limits.rpm) {
            if (typeof redis.decr === "function") {
              await redis.decr(rpmKey).catch(() => undefined);
            }
            return {
              allowed: false,
              reason: "provider_rpm_limit",
              retryAfterSeconds: secondsUntilNextMinute(nowMs),
              backend: "upstash",
            };
          }

          const rpdCount = await redis.incr(rpdKey);
          if (rpdCount === 1) await redis.expire(rpdKey, 90_000);
          if (rpdCount > limits.rpd) {
            if (typeof redis.decr === "function") {
              await Promise.all([
                redis.decr(rpmKey).catch(() => undefined),
                redis.decr(rpdKey).catch(() => undefined),
              ]);
            }
            return {
              allowed: false,
              reason: "provider_rpd_limit",
              retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
              backend: "upstash",
            };
          }

          entry.concurrent += 1;
          entry.totalRequests += 1;
          entry.minuteRequests = Math.max(entry.minuteRequests + 1, rpmCount);
          entry.dayRequests = Math.max(entry.dayRequests + 1, rpdCount);
          return { allowed: true, backend: "upstash" };
        }
      } catch {
        // Fall back to strict local in-memory accounting rather than failing open.
      }
    }

    if (entry.minuteRequests >= limits.rpm) {
      return {
        allowed: false,
        reason: "provider_rpm_limit",
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((entry.minuteWindowStart + 60_000 - nowMs) / 1000)
        ),
        backend: "memory",
      };
    }

    if (entry.dayRequests >= limits.rpd) {
      return {
        allowed: false,
        reason: "provider_rpd_limit",
        retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
        backend: "memory",
      };
    }

    if (limits.tpm && entry.minuteTokens >= limits.tpm) {
      return {
        allowed: false,
        reason: "provider_tpm_limit",
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((entry.minuteWindowStart + 60_000 - nowMs) / 1000)
        ),
        backend: "memory",
      };
    }

    if (limits.tpd && entry.dayTokens >= limits.tpd) {
      return {
        allowed: false,
        reason: "provider_tpd_limit",
        retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
        backend: "memory",
      };
    }

    entry.minuteRequests += 1;
    entry.dayRequests += 1;
    entry.concurrent += 1;
    entry.totalRequests += 1;
    return { allowed: true, backend: "memory" };
  }

  release(provider: ProviderId) {
    const entry = this.counters.get(provider);
    if (entry && entry.concurrent > 0) {
      entry.concurrent -= 1;
    }
  }

  async recordUsage(
    provider: ProviderId,
    tokens: { promptTokens?: number; completionTokens?: number }
  ) {
    const total =
      (typeof tokens.promptTokens === "number" ? tokens.promptTokens : 0) +
      (typeof tokens.completionTokens === "number" ? tokens.completionTokens : 0);
    if (total <= 0) return;

    const nowMs = Date.now();
    const entry = this.getMemoryCounter(provider, nowMs);
    entry.minuteTokens += total;
    entry.dayTokens += total;

    const redis = await this.resolveRedis();
    if (redis) {
      try {
        const minuteBucket = Math.floor(nowMs / 60_000);
        const day = utcDayKey(nowMs);
        const tpmKey = `shankargpt:quota:${provider}:tpm:${minuteBucket}`;
        const tpdKey = `shankargpt:quota:${provider}:tpd:${day}`;
        const [tpmCount, tpdCount] = await Promise.all([
          redis.incrby(tpmKey, total),
          redis.incrby(tpdKey, total),
        ]);
        if (tpmCount <= total) await redis.expire(tpmKey, 70);
        if (tpdCount <= total) await redis.expire(tpdKey, 90_000);
      } catch {
        // Non-fatal telemetry update.
      }
    }
  }

  async markError(provider: ProviderId) {
    const nowMs = Date.now();
    const entry = this.getMemoryCounter(provider, nowMs);
    entry.totalErrors += 1;
  }

  async markExhausted(provider: ProviderId, cooldownSeconds = 60) {
    const nowMs = Date.now();
    const seconds = Math.max(5, cooldownSeconds);
    const until = nowMs + seconds * 1000;
    const entry = this.getMemoryCounter(provider, nowMs);
    entry.exhaustedUntil = Math.max(entry.exhaustedUntil, until);
    entry.totalErrors += 1;

    const redis = await this.resolveRedis();
    if (redis) {
      try {
        await redis.set(
          `shankargpt:quota:${provider}:exhausted`,
          String(until),
          { ex: seconds }
        );
      } catch {
        // Local cooldown still protects this instance.
      }
    }
  }

  async markAuthBlocked(provider: ProviderId, cooldownSeconds = 300) {
    const nowMs = Date.now();
    const seconds = Math.max(5, cooldownSeconds);
    const until = nowMs + seconds * 1000;
    const entry = this.getMemoryCounter(provider, nowMs);
    entry.authBlockedUntil = Math.max(entry.authBlockedUntil, until);
    entry.totalErrors += 1;

    const redis = await this.resolveRedis();
    if (redis) {
      try {
        await redis.set(
          `shankargpt:quota:${provider}:auth_blocked`,
          String(until),
          { ex: seconds }
        );
      } catch {
        // Local cooldown still protects this instance.
      }
    }
  }

  getSnapshot(
    provider: ProviderId,
    defaults: ProviderQuotaLimits
  ): ProviderQuotaSnapshot {
    const limits = getProviderQuotaConfig(provider, defaults);
    const nowMs = Date.now();
    const entry = this.getMemoryCounter(provider, nowMs);
    return {
      provider,
      rpmCount: entry.minuteRequests,
      rpmLimit: limits.rpm,
      rpdCount: entry.dayRequests,
      rpdLimit: limits.rpd,
      concurrentCount: entry.concurrent,
      maxConcurrent: limits.maxConcurrent,
      tokensMinute: entry.minuteTokens,
      tokensToday: entry.dayTokens,
      errorCount: entry.totalErrors,
      requestCount: entry.totalRequests,
      ...(entry.exhaustedUntil > nowMs
        ? { exhaustedUntil: entry.exhaustedUntil }
        : {}),
      ...(entry.authBlockedUntil > nowMs
        ? { authBlockedUntil: entry.authBlockedUntil }
        : {}),
      backend: "memory",
    };
  }
}

export const globalQuotaManager = new QuotaManager();
