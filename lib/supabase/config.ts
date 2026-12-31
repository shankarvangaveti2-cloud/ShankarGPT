export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

export type SupabaseBrowserConfig = SupabasePublicConfig;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const json = atob(padded);
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function isUnsafeSupabaseKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const payload = decodeJwtPayload(key);
  if (payload && payload.role === "service_role") return true;
  return false;
}

export function validateSupabaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(
      "Invalid NEXT_PUBLIC_SUPABASE_URL: expected a valid HTTPS URL (e.g. https://<project-ref>.supabase.co)."
    );
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) {
    throw new Error(
      "Invalid NEXT_PUBLIC_SUPABASE_URL: HTTPS is required outside local development."
    );
  }

  return rawUrl.replace(/\/$/, "");
}

/**
 * Validate public Supabase configuration from Next.js public env vars.
 * Never reads or accepts service-role / secret keys.
 */
export function getSupabaseConfig(): SupabasePublicConfig {
  // Static property reads allow Next.js to inline NEXT_PUBLIC_* vars in client bundles.
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";

  const missing: string[] = [];
  if (!rawUrl) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!publishableKey) missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

  if (missing.length > 0) {
    throw new Error(
      `Supabase client is not configured. Missing: ${missing.join(", ")}.`
    );
  }

  if (isUnsafeSupabaseKey(publishableKey)) {
    throw new Error(
      "Unsafe Supabase key configuration: secret/service-role keys must never be used in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
    );
  }

  return {
    url: validateSupabaseUrl(rawUrl),
    publishableKey,
  };
}

/**
 * Non-throwing check for whether both required public Supabase env vars
 * are present and valid.
 */
export function isSupabaseConfigured(): boolean {
  try {
    getSupabaseConfig();
    return true;
  } catch {
    return false;
  }
}
