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

function cleanToken(raw: string | null): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value.length > 0 ? value : null;
}

function extractRequestToken(request: NextRequest): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const extracted = cleanToken(bearerMatch ? (bearerMatch[1] ?? null) : authHeader);
    if (extracted) {
      return extracted;
    }
  }

  for (const headerName of [
    "x-webhook-token",
    "x-api-key",
    "x-auth-token",
    "x-secret",
    "token",
  ]) {
    const candidate = cleanToken(request.headers.get(headerName));
    if (candidate) {
      return candidate;
    }
  }

  const searchParams = new URL(request.url).searchParams;
  for (const paramName of ["token", "api_key"]) {
    const candidate = cleanToken(searchParams.get(paramName));
    if (candidate) {
      return candidate;
    }
  }

  return null;
}

const IGNORED_DIAGNOSTIC_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "content-type",
  "accept",
  "accept-encoding",
  "user-agent",
]);

function buildSafeAuthError(
  request: NextRequest,
  providedToken: string | null,
  expectedLength: number
): string {
  const receivedHeaders = [...request.headers.keys()].filter(
    (name) => !IGNORED_DIAGNOSTIC_HEADERS.has(name.toLowerCase())
  );
  const headerInfo =
    receivedHeaders.length > 0
      ? ` Header ricevuti: ${receivedHeaders.join(", ")}.`
      : "";

  if (providedToken) {
    return `Token non corrispondente: ricevuti ${providedToken.length} caratteri invece di ${expectedLength}.${headerInfo}`;
  }
  return `Nessun token trovato (attesi ${expectedLength} caratteri in Bearer, X-Webhook-Token, X-API-Key o ?token=).${headerInfo}`;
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
    const diagnosticError = buildSafeAuthError(
      request,
      providedToken,
      expectedKey.length
    );
    recordWebhookAttempt({
      timestampIso: new Date().toISOString(),
      status: 401,
      summary: "Token webhook mancante o non valido",
      topLevelKeys: [],
      syncedDays: 0,
      syncedWorkouts: 0,
      error: diagnosticError,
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
