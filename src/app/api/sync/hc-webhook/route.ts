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

const KNOWN_TOKEN_HEADERS = [
  "x-webhook-token",
  "x-api-key",
  "x-auth-token",
  "x-secret",
  "token",
  "api-key",
  "apikey",
  "x-token",
  "x-key",
  "webhook-token",
  "health-sync-api-key",
];

const KNOWN_TOKEN_QUERY_PARAMS = [
  "token",
  "api_key",
  "apikey",
  "key",
  "secret",
  "auth",
];

const IGNORED_DIAGNOSTIC_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "content-type",
  "accept",
  "accept-encoding",
  "user-agent",
]);

function stripOptionalBearer(raw: string | null): string | null {
  if (!raw) return null;
  const bearerMatch = raw.match(/^Bearer\s+(.+)$/i);
  return cleanToken(bearerMatch ? (bearerMatch[1] ?? null) : raw);
}

function collectQueryParamKeys(request: NextRequest): string[] {
  const keys = new Set<string>();
  for (const key of request.nextUrl.searchParams.keys()) {
    keys.add(key);
  }
  try {
    for (const key of new URL(request.url).searchParams.keys()) {
      keys.add(key);
    }
  } catch {
    // Ignore malformed URL fallback
  }
  return [...keys];
}

function extractRequestToken(
  request: NextRequest,
  expectedKey: string
): string | null {
  let firstMismatchCandidate: string | null = null;

  const tryCandidate = (candidate: string | null): string | null => {
    if (!candidate) return null;
    if (verifyTokenMatch(candidate, expectedKey)) {
      return candidate;
    }
    if (!firstMismatchCandidate) {
      firstMismatchCandidate = candidate;
    }
    return null;
  };

  const authMatch = tryCandidate(
    stripOptionalBearer(request.headers.get("authorization"))
  );
  if (authMatch) return authMatch;

  for (const headerName of KNOWN_TOKEN_HEADERS) {
    const headerMatch = tryCandidate(cleanToken(request.headers.get(headerName)));
    if (headerMatch) return headerMatch;
  }

  const nextParams = request.nextUrl.searchParams;
  let urlParams: URLSearchParams | null = null;
  try {
    urlParams = new URL(request.url).searchParams;
  } catch {
    urlParams = null;
  }

  for (const paramName of KNOWN_TOKEN_QUERY_PARAMS) {
    const fromNext = tryCandidate(cleanToken(nextParams.get(paramName)));
    if (fromNext) return fromNext;
    if (urlParams) {
      const fromUrl = tryCandidate(cleanToken(urlParams.get(paramName)));
      if (fromUrl) return fromUrl;
    }
  }

  for (const [headerName, headerVal] of request.headers.entries()) {
    const lower = headerName.toLowerCase();
    if (
      IGNORED_DIAGNOSTIC_HEADERS.has(lower) ||
      lower.startsWith("x-forwarded-")
    ) {
      continue;
    }
    const cleaned = stripOptionalBearer(headerVal);
    if (cleaned && verifyTokenMatch(cleaned, expectedKey)) {
      return cleaned;
    }
  }

  return firstMismatchCandidate;
}

function buildSafeAuthError(
  request: NextRequest,
  providedToken: string | null,
  expectedLength: number
): string {
  const receivedHeaders = [...request.headers.keys()].filter(
    (name) => !IGNORED_DIAGNOSTIC_HEADERS.has(name.toLowerCase())
  );
  const queryKeys = collectQueryParamKeys(request);
  const headerInfo =
    receivedHeaders.length > 0
      ? ` Header ricevuti: ${receivedHeaders.join(", ")}.`
      : "";
  const queryInfo =
    queryKeys.length > 0
      ? ` Query params ricevuti: ${queryKeys.join(", ")}.`
      : "";

  if (providedToken) {
    return `Token non corrispondente: ricevuti ${providedToken.length} caratteri invece di ${expectedLength}.${headerInfo}${queryInfo}`;
  }
  return `Nessun token trovato (attesi ${expectedLength} caratteri in Bearer, X-Webhook-Token, X-API-Key o ?token=).${headerInfo}${queryInfo}`;
}

const HEALTH_DATA_CONTAINER_KEYS = new Set([
  "steps",
  "sleep",
  "exercise",
  "heart_rate",
  "heart_rate_variability",
  "resting_heart_rate",
  "weight",
  "distance",
  "hydration",
  "nutrition",
  "data",
  "records",
]);

function isNotificationOnlyPayload(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.title !== "string" || typeof obj.message !== "string") {
    return false;
  }
  return !Object.keys(obj).some((k) => HEALTH_DATA_CONTAINER_KEYS.has(k));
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

  const providedToken = extractRequestToken(request, expectedKey);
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

  if (isWebhookTestPing(rawBody)) {
    recordWebhookAttempt({
      timestampIso: new Date().toISOString(),
      status: 200,
      summary:
        "Test HC Webhook riuscito (payload di prova verificato, non salvato nel DB)",
      topLevelKeys,
      syncedDays: 0,
      syncedWorkouts: 0,
    });
    return NextResponse.json(
      {
        ok: true,
        ping: true,
        parsedDays: normalized.dayBiometrics.length,
        parsedWorkouts: normalized.workouts.length,
        message: "Connessione HC Webhook verificata con successo!",
      },
      { status: 200 }
    );
  }

  if (
    normalized.dayBiometrics.length === 0 &&
    normalized.dayNutrition.length === 0 &&
    normalized.workouts.length === 0 &&
    isNotificationOnlyPayload(rawBody)
  ) {
    return NextResponse.json(
      {
        ok: true,
        notificationAck: true,
        message: "Notifica HC Webhook ricevuta.",
      },
      { status: 200 }
    );
  }

  if (
    normalized.dayBiometrics.length === 0 &&
    normalized.dayNutrition.length === 0 &&
    normalized.workouts.length === 0
  ) {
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
