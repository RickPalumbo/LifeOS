import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  isWebhookTestPing,
  parseUniversalHealthPayload,
  persistNormalizedHealthImport,
} from "@/lib/health/hc-webhook";
import { recordWebhookAttempt } from "@/lib/health/webhook-diagnostics";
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

function getTopLevelKeys(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return [`array[${raw.length}]`];
  }
  if (typeof raw === "object" && raw !== null) {
    return Object.keys(raw as Record<string, unknown>);
  }
  return [];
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
    recordWebhookAttempt({
      timestampIso: new Date().toISOString(),
      status: 401,
      summary: "Token webhook mancante o non valido",
      topLevelKeys: [],
      syncedDays: 0,
      syncedWorkouts: 0,
      error: "Authorization Bearer / X-Webhook-Token non valido.",
    });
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
    recordWebhookAttempt({
      timestampIso: new Date().toISOString(),
      status: 400,
      summary: "Body JSON non valido",
      topLevelKeys: [],
      syncedDays: 0,
      syncedWorkouts: 0,
      error: "Il telefono ha inviato un payload non JSON.",
    });
    return NextResponse.json(
      { error: "Body JSON non valido." },
      { status: 400 }
    );
  }

  const topLevelKeys = getTopLevelKeys(rawBody);
  const normalized = parseUniversalHealthPayload(rawBody);

  if (
    normalized.dayBiometrics.length === 0 &&
    normalized.dayNutrition.length === 0 &&
    normalized.workouts.length === 0
  ) {
    if (isWebhookTestPing(rawBody)) {
      recordWebhookAttempt({
        timestampIso: new Date().toISOString(),
        status: 200,
        summary: "Test ping HC Webhook riuscito",
        topLevelKeys,
        syncedDays: 0,
        syncedWorkouts: 0,
      });
      return NextResponse.json(
        {
          ok: true,
          ping: true,
          message: "Connessione HC Webhook verificata con successo!",
        },
        { status: 200 }
      );
    }

    const errMsg = `Nessun dato biometrico o allenamento riconosciuto (chiavi ricevute: ${topLevelKeys.join(", ") || "nessuna"}).`;
    recordWebhookAttempt({
      timestampIso: new Date().toISOString(),
      status: 400,
      summary: "Payload non riconosciuto",
      topLevelKeys,
      syncedDays: 0,
      syncedWorkouts: 0,
      error: errMsg,
    });
    return NextResponse.json({ error: errMsg }, { status: 400 });
  }

  try {
    const result = await persistNormalizedHealthImport(normalized);
    recordWebhookAttempt({
      timestampIso: new Date().toISOString(),
      status: 200,
      summary: `Sincronizzati ${result.syncedDays} giorni e ${result.syncedWorkouts} allenamenti`,
      topLevelKeys,
      syncedDays: result.syncedDays,
      syncedWorkouts: result.syncedWorkouts,
    });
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
    recordWebhookAttempt({
      timestampIso: new Date().toISOString(),
      status: 500,
      summary: "Errore salvataggio DB",
      topLevelKeys,
      syncedDays: 0,
      syncedWorkouts: 0,
      error: message,
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
