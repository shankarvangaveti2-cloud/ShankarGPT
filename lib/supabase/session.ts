import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { getSupabaseConfig, isSupabaseConfigured } from "./config.ts";

export interface CookieRecord {
  name: string;
  value: string;
}

export interface CookieMutation {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}

export interface CookieStoreAdapter {
  getAll(): CookieRecord[];
  set(
    name: string,
    value: string,
    options?: Record<string, unknown>
  ): void;
}

export const DEFAULT_PROTECTED_PREFIXES: readonly string[] = ["/account"];
export const PASSTHROUGH_API_PREFIXES: readonly string[] = [
  "/api/chat",
  "/api/health",
];

export function isProtectedPath(
  pathname: string,
  protectedPrefixes: readonly string[] = DEFAULT_PROTECTED_PREFIXES
): boolean {
  return protectedPrefixes.some(
    prefix => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isPassthroughApiPath(pathname: string): boolean {
  return PASSTHROUGH_API_PREFIXES.some(
    prefix => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * Create a @supabase/ssr server client from a framework cookie store adapter.
 */
export function createServerClientWithCookies(
  cookieStore: CookieStoreAdapter
): SupabaseClient {
  const { url, publishableKey } = getSupabaseConfig();
  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Server Components cannot mutate response cookies directly;
          // middleware refreshes session cookies on each request.
        }
      },
    },
  });
}

/**
 * Verify the authenticated user strictly via supabase.auth.getUser().
 * Never trusts getSession() alone for server-side authorization.
 */
export async function verifySupabaseUser(
  client: Pick<SupabaseClient, "auth">
): Promise<User | null> {
  try {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) {
      return null;
    }
    return data.user;
  } catch {
    return null;
  }
}

export interface SessionMiddlewareAdapter<TResponse> {
  pathname: string;
  getRequestCookies: () => CookieRecord[];
  setRequestCookie: (name: string, value: string) => void;
  createNextResponse: () => TResponse;
  setResponseCookie: (
    response: TResponse,
    cookie: CookieMutation
  ) => void;
  createJsonResponse: (
    body: Record<string, unknown>,
    status: number
  ) => TResponse;
  protectedPrefixes?: readonly string[];
  createClient?: typeof createServerClient;
}

/**
 * Core cookie-refresh and auth verification flow used by middleware.ts.
 * Keeps "/" and existing guest chat routes accessible without authentication
 * while enforcing verified auth.getUser() checks on protected paths.
 */
export async function refreshSessionWithAdapter<TResponse>(
  adapter: SessionMiddlewareAdapter<TResponse>
): Promise<TResponse> {
  const protectedRoute = isProtectedPath(
    adapter.pathname,
    adapter.protectedPrefixes ?? DEFAULT_PROTECTED_PREFIXES
  );

  // Never add latency or interfere with guest AI streaming or health checks.
  if (isPassthroughApiPath(adapter.pathname)) {
    return adapter.createNextResponse();
  }

  let response = adapter.createNextResponse();

  if (!isSupabaseConfigured()) {
    if (protectedRoute) {
      return adapter.createJsonResponse(
        { error: "Authentication service is not configured." },
        503
      );
    }
    return response;
  }

  const requestCookies = adapter.getRequestCookies();
  const hasAuthCookie = requestCookies.some(c => c.name.startsWith("sb-"));

  // Guest visitors on public routes without Supabase cookies skip unnecessary auth round-trips.
  if (!protectedRoute && !hasAuthCookie) {
    return response;
  }

  const { url, publishableKey } = getSupabaseConfig();
  const makeClient = adapter.createClient ?? createServerClient;

  const supabase = makeClient(url, publishableKey, {
    cookies: {
      getAll() {
        return adapter.getRequestCookies();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          adapter.setRequestCookie(name, value)
        );
        response = adapter.createNextResponse();
        cookiesToSet.forEach(cookie =>
          adapter.setResponseCookie(response, cookie)
        );
      },
    },
  });

  // Always verify session authenticity with auth.getUser() on the server.
  const user = await verifySupabaseUser(supabase);

  if (protectedRoute && !user) {
    return adapter.createJsonResponse(
      { error: "Authentication required." },
      401
    );
  }

  return response;
}
