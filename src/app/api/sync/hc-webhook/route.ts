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

const NOTIFICATION_ALLOWED_KEYS = new Set([
  "title",
  "message",
  "body",
  "text",
  "timestamp",
  "app_version",
  "status",
  "event",
]);

function isNotificationOnlyPayload(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) return false;
  const hasNotificationKey = "title" in obj || "message" in obj;
  if (!hasNotificationKey) return false;
  return keys.every((k) => NOTIFICATION_ALLOWED_KEYS.has(k));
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

function logWebhookSummary(
  status: number,
  rawBody: unknown,
  topLevelKeys: string[],
  result?: { syncedDays: number; syncedWorkouts: number; note?: string }
): void {
  const counts: Record<string, number> = {};
  let sleepWithStages = 0;
  const stageSampleTypes = new Set<string>();

  if (typeof rawBody === "object" && rawBody !== null && !Array.isArray(rawBody)) {
    const root = rawBody as Record<string, unknown>;
    const container =
      typeof root.data === "object" && root.data !== null && !Array.isArray(root.data)
        ? (root.data as Record<string, unknown>)
        : root;

    for (const [k, v] of Object.entries(container)) {
      if (!Array.isArray(v)) continue;
      counts[k] = v.length;
      if (k.toLowerCase().includes("sleep")) {
        for (const item of v) {
          if (typeof item === "object" && item !== null && Array.isArray((item as { stages?: unknown }).stages)) {
            const stages = (item as { stages: unknown[] }).stages;
            if (stages.length > 0) sleepWithStages += 1;
            for (const st of stages.slice(0, 12)) {
              if (typeof st === "object" && st !== null) {
                const sVal = (st as Record<string, unknown>).stage ?? (st as Record<string, unknown>).stage_type;
                if (typeof sVal === "string" || typeof sVal === "number") {
                  stageSampleTypes.add(String(sVal));
                }
              }
            }
          }
        }
      }
    }
  } else if (Array.isArray(rawBody)) {
    counts.arrayItems = rawBody.length;
  }

  console.info(
    "[hc-webhook]",
    JSON.stringify({
      status,
      topLevelKeys: topLevelKeys.slice(0, 20),
      counts,
      sleepWithStages,
      stageSampleTypes: [...stageSampleTypes].slice(0, 10),
      syncedDays: result?.syncedDays ?? 0,
      syncedWorkouts: result?.syncedWorkouts ?? 0,
      note: result?.note,
    })
  );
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
    logWebhookSummary(401, null, [], {
      syncedDays: 0,
      syncedWorkouts: 0,
      note: "auth_failed",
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
    logWebhookSummary(200, rawBody, topLevelKeys, {
      syncedDays: 0,
      syncedWorkouts: 0,
      note: "test_ping",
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
    normalized.workouts.length === 0
  ) {
    if (isNotificationOnlyPayload(rawBody)) {
      logWebhookSummary(200, rawBody, topLevelKeys, {
        syncedDays: 0,
        syncedWorkouts: 0,
        note: "notification_ack",
      });
      return NextResponse.json(
        {
          ok: true,
          notificationAck: true,
          message:
            "Notifica ricevuta e ignorata (usa la sezione Webhooks per i dati Health Connect).",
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
    logWebhookSummary(400, rawBody, topLevelKeys, {
      syncedDays: 0,
      syncedWorkouts: 0,
      note: "unrecognized",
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
    logWebhookSummary(200, rawBody, topLevelKeys, {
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
    logWebhookSummary(500, rawBody, topLevelKeys, {
      syncedDays: 0,
      syncedWorkouts: 0,
      note: "db_error",
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
