import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  exchangeCodeAndStoreTokens,
  OAUTH_STATE_COOKIE_NAME,
  shouldUseSecureCookie,
} from "@/lib/google-calendar";

function statesMatch(actual: string, expected: string): boolean {
  const actualBuf = Buffer.from(actual, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

function buildRedirectResponse(
  baseOrigin: string,
  query: string
): NextResponse {
  const targetUrl = new URL(`/${query}`, baseOrigin);
  const response = NextResponse.redirect(targetUrl);
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
    httpOnly: true,
    secure: shouldUseSecureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestUrl = new URL(request.url);
  const baseOrigin = process.env.NEXT_PUBLIC_APP_URL || requestUrl.origin;

  const oauthError = requestUrl.searchParams.get("error");
  if (oauthError) {
    return buildRedirectResponse(
      baseOrigin,
      `?calendar=error&reason=${encodeURIComponent(oauthError)}`
    );
  }

  const code = requestUrl.searchParams.get("code");
  const state = requestUrl.searchParams.get("state");

  if (!code) {
    return buildRedirectResponse(
      baseOrigin,
      "?calendar=error&reason=missing_code"
    );
  }

  const cookieStore = await cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE_NAME)?.value;

  if (!state || !expectedState || !statesMatch(state, expectedState)) {
    return buildRedirectResponse(
      baseOrigin,
      "?calendar=error&reason=invalid_state"
    );
  }

  try {
    await exchangeCodeAndStoreTokens(code);
    return buildRedirectResponse(baseOrigin, "?calendar=connected");
  } catch (err) {
    const reason =
      err instanceof Error ? err.message : "token_exchange_failed";
    console.error("Google OAuth callback error:", err);
    return buildRedirectResponse(
      baseOrigin,
      `?calendar=error&reason=${encodeURIComponent(reason.slice(0, 120))}`
    );
  }
}
