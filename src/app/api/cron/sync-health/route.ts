import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { GoogleCalendarAuthError } from "@/lib/google-calendar";
import {
  GoogleHealthScopeError,
  syncGoogleHealthData,
} from "@/lib/google-health";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function timingSafeMatches(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function isAuthorizedCronRequest(authHeader: string | null): {
  configured: boolean;
  authorized: boolean;
} {
  const allowedTokens = [
    process.env.CRON_SECRET?.trim(),
    process.env.HEALTH_SYNC_API_KEY?.trim(),
  ].filter((token): token is string => Boolean(token && token.length > 0));

  if (allowedTokens.length === 0) {
    return { configured: false, authorized: false };
  }

  if (!authHeader) {
    return { configured: true, authorized: false };
  }

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const providedToken = match?.[1]?.trim();
  if (!providedToken) {
    return { configured: true, authorized: false };
  }

  const authorized = allowedTokens.some((expected) =>
    timingSafeMatches(providedToken, expected)
  );
  return { configured: true, authorized };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = isAuthorizedCronRequest(request.headers.get("authorization"));
  if (!auth.configured) {
    return NextResponse.json(
      {
        error:
          "CRON_SECRET e HEALTH_SYNC_API_KEY non configurate sul server.",
      },
      { status: 500 }
    );
  }

  if (!auth.authorized) {
    return NextResponse.json(
      { error: "Authorization bearer token non valido." },
      { status: 401 }
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase non è configurato sul server." },
      { status: 503 }
    );
  }

  try {
    const rawDays = Number(new URL(request.url).searchParams.get("days") ?? "7");
    const days = Number.isFinite(rawDays)
      ? Math.min(90, Math.max(7, Math.round(rawDays)))
      : 7;

    const result = await syncGoogleHealthData({ days });
    return NextResponse.json(
      {
        ...result,
        ok: true,
        triggeredAt: new Date().toISOString(),
      },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof GoogleHealthScopeError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    const message =
      err instanceof Error
        ? err.message
        : "Errore durante il cron sync di Google Health.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
