import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  buildGoogleAuthUrl,
  isGoogleOAuthConfigured,
  OAUTH_STATE_COOKIE_NAME,
  shouldUseSecureCookie,
} from "@/lib/google-calendar";

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isGoogleOAuthConfigured()) {
    return NextResponse.json(
      {
        error:
          "Google OAuth environment variables (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI) are missing.",
      },
      { status: 500 }
    );
  }

  const scopeParam = new URL(request.url).searchParams.get("scope");
  const mode = scopeParam === "health" ? "health" : "default";

  const state = randomBytes(16).toString("hex");
  const authUrl = buildGoogleAuthUrl(state, mode);

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, state, {
    httpOnly: true,
    secure: shouldUseSecureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });

  return response;
}
