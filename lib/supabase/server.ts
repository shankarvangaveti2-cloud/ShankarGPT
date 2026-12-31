import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { isSupabaseConfigured } from "./config.ts";
import {
  createServerClientWithCookies,
  verifySupabaseUser,
} from "./session.ts";

/**
 * Create a server Supabase client bound to Next.js 15 asynchronous cookies().
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClientWithCookies(cookieStore);
}

/**
 * Verify the signed-in user via Supabase Auth (auth.getUser), failing closed
 * to null when Supabase is not configured or verification fails.
 * Never trusts getSession() alone for server-side authorization.
 */
export async function getAuthenticatedServerUser(): Promise<User | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const supabase = await createSupabaseServerClient();
    return await verifySupabaseUser(supabase);
  } catch {
    return null;
  }
}
