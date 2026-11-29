import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  parseUniversalHealthPayload,
  persistNormalizedHealthImport,
} from "@/lib/health/hc-webhook";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verifyTokenMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function extractRequestToken(request: NextRequest): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }

  const webhookToken = request.headers.get("x-webhook-token");
  if (webhookToken?.trim()) {
    return webhookToken.trim();
  }

  const queryToken = new URL(request.url).searchParams.get("token");
  if (queryToken?.trim()) {
    return queryToken.trim();
  }

  return null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const expectedKey = process.env.HEALTH_SYNC_API_KEY?.trim();
  if (!expectedKey) {
    return NextResponse.json(
      { error: "HEALTH_SYNC_API_KEY non configurata sul server." },
      { status: 500 }
    );
  }

  const providedToken = extractRequestToken(request);
  if (!providedToken || !verifyTokenMatch(providedToken, expectedKey)) {
    return NextResponse.json(
      { error: "Token webhook non valido o mancante." },
      { status: 401 }
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase non è configurato sul server." },
      { status: 503 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Body JSON non valido." },
      { status: 400 }
    );
  }

  const normalized = parseUniversalHealthPayload(rawBody);
  if (
    normalized.dayBiometrics.length === 0 &&
    normalized.dayNutrition.length === 0 &&
    normalized.workouts.length === 0
  ) {
    return NextResponse.json(
      {
        error:
          "Nessun dato biometrico o allenamento riconosciuto nel payload HC Webhook.",
      },
      { status: 400 }
    );
  }

  try {
    const result = await persistNormalizedHealthImport(normalized);
    return NextResponse.json(
      {
        ok: true,
        ...result,
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore persistenza HC Webhook.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
