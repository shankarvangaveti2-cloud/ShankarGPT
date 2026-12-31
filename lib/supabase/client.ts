"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseConfig,
  isSupabaseConfigured,
  type SupabaseBrowserConfig,
} from "./config.ts";

export {
  getSupabaseConfig as getSupabaseBrowserConfig,
  isSupabaseConfigured,
  type SupabaseBrowserConfig,
};

/**
 * Create a browser Supabase client backed by HTTP cookies via @supabase/ssr
 * so PKCE OAuth and server components share the same session.
 */
export function createSupabaseBrowserClient(): SupabaseClient {
  const { url, publishableKey } = getSupabaseConfig();
  return createBrowserClient(url, publishableKey);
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
