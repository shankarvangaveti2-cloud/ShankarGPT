"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface SupabaseBrowserConfig {
  url: string;
  publishableKey: string;
}

function validateSupabaseUrl(rawUrl: string): string {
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
 * Validate public Supabase browser configuration from Next.js public env vars.
 * Never reads or accepts service-role / secret keys.
 */
export function getSupabaseBrowserConfig(): SupabaseBrowserConfig {
  // Static property reads allow Next.js to inline NEXT_PUBLIC_* vars in client bundles.
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";

  const missing: string[] = [];
  if (!rawUrl) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!publishableKey) missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

  if (missing.length > 0) {
    throw new Error(
      `Supabase browser client is not configured. Missing: ${missing.join(", ")}.`
    );
  }

  if (publishableKey.startsWith("sb_secret_")) {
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
 * are present and valid for browser usage.
 */
export function isSupabaseConfigured(): boolean {
  try {
    getSupabaseBrowserConfig();
    return true;
  } catch {
    return false;
  }
}

/**
 * Create a new browser Supabase client using only public/publishable credentials.
 */
export function createSupabaseBrowserClient(): SupabaseClient {
  const { url, publishableKey } = getSupabaseBrowserConfig();
  return createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

let browserClientSingleton: SupabaseClient | undefined;

/**
 * Return a memoized browser Supabase client so React 19 / App Router
 * components share a single instance without duplicate auth listeners.
 */
export function getSupabaseBrowserClient(): SupabaseClient {
  if (typeof window === "undefined") {
    return createSupabaseBrowserClient();
  }
  if (!browserClientSingleton) {
    browserClientSingleton = createSupabaseBrowserClient();
  }
  return browserClientSingleton;
}
