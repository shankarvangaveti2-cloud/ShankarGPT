// Shared environment-variable parsing for server settings.
//
// All migrated settings use one precedence rule, highest first:
//   1. SHANKARGPT_* (current name)
//   2. KOPPUGPT_* (legacy name, kept for backward compatibility)
//   3. The caller's default
//
// An empty or invalid value under an earlier name must NOT shadow a valid
// value under a later name: parsing skips entries that are missing, blank,
// non-numeric/non-positive (ints) or not one of the allowed enum values
// (case-insensitive, trimmed), and only the first *valid* value wins.

type EnvMap = Readonly<Record<string, string | undefined>>;

/** Parse one raw env value as a positive integer (floored), else undefined. */
export function parsePositiveIntEnvValue(
  raw: string | undefined | null
): number | undefined {
  if (raw === undefined || raw === null || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : undefined;
}

/**
 * Return the first valid positive integer across `names` (in order), or
 * undefined when none of them holds a valid value.
 */
export function firstPositiveIntFromEnv(
  names: readonly string[],
  env: EnvMap = process.env
): number | undefined {
  for (const name of names) {
    const parsed = parsePositiveIntEnvValue(env[name]);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

/**
 * Return the first valid enum value across `names` (in order). Values are
 * matched case-insensitively after trimming; the canonical (lowercase)
 * allowed literal is returned. Blank/invalid entries are skipped so they
 * never shadow a valid legacy value.
 */
export function firstEnumFromEnv<T extends string>(
  names: readonly string[],
  allowed: readonly T[],
  env: EnvMap = process.env
): T | undefined {
  const allowedSet = new Set<string>(allowed);
  for (const name of names) {
    const raw = env[name]?.trim().toLowerCase();
    if (raw && allowedSet.has(raw)) return raw as T;
  }
  return undefined;
}
