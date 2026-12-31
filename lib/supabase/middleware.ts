import { NextResponse, type NextRequest } from "next/server";
import {
  refreshSessionWithAdapter,
  type SessionMiddlewareAdapter,
} from "./session.ts";

export {
  DEFAULT_PROTECTED_PREFIXES,
  isProtectedPath,
  isPassthroughApiPath,
} from "./session.ts";

export type UpdateSessionOptions = Pick<
  SessionMiddlewareAdapter<NextResponse>,
  "protectedPrefixes" | "createClient"
>;

/**
 * Refresh Supabase auth cookies cleanly on Next.js middleware requests and
 * verify user identity strictly via supabase.auth.getUser().
 */
export async function updateSession(
  request: NextRequest,
  options: UpdateSessionOptions = {}
): Promise<NextResponse> {
  return refreshSessionWithAdapter<NextResponse>({
    pathname: request.nextUrl.pathname,
    getRequestCookies: () => request.cookies.getAll(),
    setRequestCookie: (name, value) => {
      request.cookies.set(name, value);
    },
    createNextResponse: () => NextResponse.next({ request }),
    setResponseCookie: (response, { name, value, options: cookieOptions }) => {
      response.cookies.set(name, value, cookieOptions);
    },
    createJsonResponse: (body, status) => NextResponse.json(body, { status }),
    protectedPrefixes: options.protectedPrefixes,
    createClient: options.createClient,
  });
}
