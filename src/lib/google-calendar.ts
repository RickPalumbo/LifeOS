import { google } from "googleapis";
import { cookies } from "next/headers";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { fetchAllIcalFeedEventsForDate } from "@/lib/ical";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { buildRomeIso, getUserTimeZone } from "@/lib/time";
import type {
  CalendarEventSummary,
  CalendarEventsResult,
  ProposedCalendarEvent,
  ProposedEventCategory,
  UserTokenRow,
} from "@/types/lifeos";

export const OAUTH_STATE_COOKIE_NAME = "lifeos_oauth_state";
const TOKEN_COOKIE_NAME = "lifeos_gcal_tokens";
const OAUTH_PROVIDER = "google_calendar";
const TOKEN_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/tasks",
];

const GOOGLE_HEALTH_SCOPES = [
  "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
  "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
  "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
];

const CATEGORY_COLOR_ID: Record<ProposedEventCategory, string> = {
  RUN: "10",
  MEAL: "5",
  RECOVERY: "7",
};

interface CookieTokenEnvelope {
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  expiryDateMs: number | null;
  scope: string | null;
}

interface DecryptedTokens {
  accessToken: string;
  refreshToken: string;
  expiryDateMs: number | null;
  scope: string | null;
}

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

export class GoogleCalendarAuthError extends Error {
  readonly status = 401;

  constructor(message: string) {
    super(message);
    this.name = "GoogleCalendarAuthError";
  }
}

export function shouldUseSecureCookie(): boolean {
  if (process.env.NODE_ENV !== "production") {
    return false;
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const redirectUri = process.env.GOOGLE_REDIRECT_URI ?? "";
  const isPlainHttpLocalhost =
    appUrl.startsWith("http://localhost") ||
    appUrl.startsWith("http://127.0.0.1") ||
    redirectUri.startsWith("http://localhost") ||
    redirectUri.startsWith("http://127.0.0.1");

  return !isPlainHttpLocalhost;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REDIRECT_URI
  );
}

function createOAuth2Client(): OAuth2Client {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "Google OAuth environment variables (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI) are not configured."
    );
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function buildGoogleAuthUrl(
  state: string,
  mode: "default" | "health" = "default"
): string {
  const oauth2Client = createOAuth2Client();
  const scopes =
    mode === "health"
      ? [...GOOGLE_CALENDAR_SCOPES, ...GOOGLE_HEALTH_SCOPES]
      : GOOGLE_CALENDAR_SCOPES;
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: false,
    scope: scopes,
    state,
  });
}

function parseCookieEnvelope(raw: string): CookieTokenEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (
      typeof candidate.encryptedAccessToken !== "string" ||
      typeof candidate.encryptedRefreshToken !== "string"
    ) {
      return null;
    }

    const expiryDateMs =
      typeof candidate.expiryDateMs === "number" &&
      Number.isFinite(candidate.expiryDateMs)
        ? candidate.expiryDateMs
        : null;
    const scope = typeof candidate.scope === "string" ? candidate.scope : null;

    return {
      encryptedAccessToken: candidate.encryptedAccessToken,
      encryptedRefreshToken: candidate.encryptedRefreshToken,
      expiryDateMs,
      scope,
    };
  } catch {
    return null;
  }
}

async function loadTokensFromCookie(): Promise<DecryptedTokens | null> {
  try {
    const cookieStore = await cookies();
    const rawCookie = cookieStore.get(TOKEN_COOKIE_NAME)?.value;
    if (!rawCookie) {
      return null;
    }

    const envelope = parseCookieEnvelope(rawCookie);
    if (!envelope) {
      return null;
    }

    const accessToken = decryptSecret(envelope.encryptedAccessToken);
    const refreshToken = decryptSecret(envelope.encryptedRefreshToken);

    if (!accessToken && !refreshToken) {
      return null;
    }

    return {
      accessToken,
      refreshToken,
      expiryDateMs: envelope.expiryDateMs,
      scope: envelope.scope,
    };
  } catch {
    return null;
  }
}

async function loadTokensFromSupabase(): Promise<DecryptedTokens | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("user_tokens")
      .select(
        "provider, encrypted_access_token, encrypted_refresh_token, expiry_date, scope"
      )
      .eq("provider", OAUTH_PROVIDER)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    const row = data as UserTokenRow;
    const accessToken = decryptSecret(row.encrypted_access_token);
    const refreshToken = decryptSecret(row.encrypted_refresh_token);

    if (!accessToken && !refreshToken) {
      return null;
    }

    const parsedExpiry = row.expiry_date ? Date.parse(row.expiry_date) : NaN;

    return {
      accessToken,
      refreshToken,
      expiryDateMs: Number.isNaN(parsedExpiry) ? null : parsedExpiry,
      scope: row.scope ?? null,
    };
  } catch {
    return null;
  }
}

async function loadStoredTokens(): Promise<DecryptedTokens | null> {
  const fromCookie = await loadTokensFromCookie();
  if (fromCookie) {
    return fromCookie;
  }
  return loadTokensFromSupabase();
}

async function persistTokens(tokens: DecryptedTokens): Promise<void> {
  const encryptedAccessToken = encryptSecret(tokens.accessToken);
  const encryptedRefreshToken = encryptSecret(tokens.refreshToken);

  const envelope: CookieTokenEnvelope = {
    encryptedAccessToken,
    encryptedRefreshToken,
    expiryDateMs: tokens.expiryDateMs,
    scope: tokens.scope,
  };

  try {
    const cookieStore = await cookies();
    cookieStore.set(TOKEN_COOKIE_NAME, JSON.stringify(envelope), {
      httpOnly: true,
      secure: shouldUseSecureCookie(),
      sameSite: "lax",
      path: "/",
      maxAge: TOKEN_COOKIE_MAX_AGE_SECONDS,
    });
  } catch (err) {
    // Next.js forbids modifying cookies during Server Component renders.
    const message = err instanceof Error ? err.message : "";
    if (!message.includes("Cookies can only be modified")) {
      throw err;
    }
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdminClient();
    const row: UserTokenRow = {
      provider: OAUTH_PROVIDER,
      encrypted_access_token: encryptedAccessToken,
      encrypted_refresh_token: encryptedRefreshToken,
      expiry_date:
        tokens.expiryDateMs !== null
          ? new Date(tokens.expiryDateMs).toISOString()
          : null,
      scope: tokens.scope,
      updated_at: new Date().toISOString(),
    };

    const { error } = await supabase
      .from("user_tokens")
      .upsert(row, { onConflict: "provider" });

    if (error) {
      throw new Error(`Failed to persist Google tokens to Supabase: ${error.message}`);
    }
  }
}

export async function exchangeCodeAndStoreTokens(code: string): Promise<void> {
  const oauth2Client = createOAuth2Client();
  const { tokens } = await oauth2Client.getToken(code);

  if (!tokens.access_token) {
    throw new Error("Google OAuth token exchange did not return an access token.");
  }

  const existing = await loadStoredTokens();
  const refreshToken = tokens.refresh_token || existing?.refreshToken || "";

  await persistTokens({
    accessToken: tokens.access_token,
    refreshToken,
    expiryDateMs:
      typeof tokens.expiry_date === "number" ? tokens.expiry_date : null,
    scope: tokens.scope ?? existing?.scope ?? null,
  });
}

export async function clearStoredGoogleTokens(): Promise<void> {
  // Best-effort token revocation on Google before clearing local cookie/DB
  try {
    const existing = await loadStoredTokens();
    const tokenToRevoke = existing?.refreshToken || existing?.accessToken || "";
    if (tokenToRevoke) {
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ token: tokenToRevoke }).toString(),
        signal: AbortSignal.timeout(4000),
      });
    }
  } catch {
    // Network or already-revoked tokens must never block local disconnection
  }

  try {
    const cookieStore = await cookies();
    cookieStore.set(TOKEN_COOKIE_NAME, "", {
      httpOnly: true,
      secure: shouldUseSecureCookie(),
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (!message.includes("Cookies can only be modified")) {
      throw err;
    }
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdminClient();
    const { error } = await supabase
      .from("user_tokens")
      .delete()
      .eq("provider", OAUTH_PROVIDER);

    if (error) {
      throw new Error(`Failed to clear Google tokens in Supabase: ${error.message}`);
    }
  }
}

export async function isCalendarConnected(): Promise<boolean> {
  if (!isGoogleOAuthConfigured()) {
    return false;
  }
  const tokens = await loadStoredTokens();
  return tokens !== null;
}

export async function getGrantedGoogleScopes(): Promise<string[]> {
  const tokens = await loadStoredTokens();
  if (!tokens?.scope) {
    return [];
  }
  return tokens.scope.split(/\s+/).filter(Boolean);
}

export function hasGoogleTasksScope(scopes: string[]): boolean {
  return scopes.some((s) => s.includes("/auth/tasks"));
}

export function hasGoogleHealthScope(scopes: string[]): boolean {
  return scopes.some((s) => s.includes("/auth/googlehealth."));
}

export function isInvalidGrantError(err: unknown, depth = 0): boolean {
  if (depth > 3 || err === null || err === undefined) {
    return false;
  }

  if (err instanceof Error && err.message.toLowerCase().includes("invalid_grant")) {
    return true;
  }

  if (typeof err === "object") {
    const obj = err as {
      error?: unknown;
      response?: { data?: { error?: unknown; error_description?: unknown } };
      cause?: unknown;
    };

    if (obj.error === "invalid_grant") {
      return true;
    }
    if (obj.response?.data?.error === "invalid_grant") {
      return true;
    }
    if (
      typeof obj.response?.data?.error_description === "string" &&
      obj.response.data.error_description.toLowerCase().includes("invalid_grant")
    ) {
      return true;
    }
    if (obj.cause && isInvalidGrantError(obj.cause, depth + 1)) {
      return true;
    }
  }

  return false;
}

interface AuthenticatedClientHandle {
  oauth2Client: OAuth2Client;
  flushPendingPersistence: () => Promise<void>;
}

export async function getAuthenticatedOAuth2Client(): Promise<AuthenticatedClientHandle | null> {
  const stored = await loadStoredTokens();
  if (!stored) {
    return null;
  }

  const oauth2Client = createOAuth2Client();
  let currentTokens: DecryptedTokens = { ...stored };

  oauth2Client.setCredentials({
    access_token: stored.accessToken || undefined,
    refresh_token: stored.refreshToken || undefined,
    expiry_date: stored.expiryDateMs ?? undefined,
    scope: stored.scope ?? undefined,
  });

  let pendingPersist: Promise<void> | null = null;

  oauth2Client.on("tokens", (newTokens) => {
    const nextTokens: DecryptedTokens = {
      accessToken: newTokens.access_token || currentTokens.accessToken,
      refreshToken: newTokens.refresh_token || currentTokens.refreshToken,
      expiryDateMs:
        typeof newTokens.expiry_date === "number"
          ? newTokens.expiry_date
          : currentTokens.expiryDateMs,
      scope: newTokens.scope ?? currentTokens.scope,
    };

    currentTokens = nextTokens;
    pendingPersist = persistTokens(nextTokens).catch((persistErr) => {
      console.error("Failed to persist refreshed Google tokens:", persistErr);
    });
  });

  const isExpiringSoon =
    !stored.accessToken ||
    (stored.expiryDateMs !== null && stored.expiryDateMs <= Date.now() + 60_000);

  if (isExpiringSoon && stored.refreshToken) {
    await oauth2Client.getAccessToken();
    if (pendingPersist) {
      await pendingPersist;
      pendingPersist = null;
    }
  }

  return {
    oauth2Client,
    flushPendingPersistence: async () => {
      if (pendingPersist) {
        await pendingPersist;
        pendingPersist = null;
      }
    },
  };
}

function deduplicateAndSortEvents(
  events: CalendarEventSummary[]
): CalendarEventSummary[] {
  const seen = new Set<string>();
  const unique: CalendarEventSummary[] = [];

  for (const ev of events) {
    const dedupKey = `${ev.summary.trim().toLowerCase()}|${new Date(ev.startIso).getTime()}|${new Date(ev.endIso).getTime()}`;
    if (seen.has(dedupKey)) {
      continue;
    }
    seen.add(dedupKey);
    unique.push(ev);
  }

  return unique.sort(
    (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime()
  );
}

export async function getTodayEvents(
  date: string
): Promise<CalendarEventsResult> {
  const icalEventsPromise = fetchAllIcalFeedEventsForDate(date);

  if (!isGoogleOAuthConfigured()) {
    const icalEvents = await icalEventsPromise;
    return { connected: false, events: deduplicateAndSortEvents(icalEvents) };
  }

  let handle: AuthenticatedClientHandle | null = null;

  try {
    handle = await getAuthenticatedOAuth2Client();
    if (!handle) {
      const icalEvents = await icalEventsPromise;
      return { connected: false, events: deduplicateAndSortEvents(icalEvents) };
    }

    const timeZone = getUserTimeZone();
    const calendar = google.calendar({
      version: "v3",
      auth: handle.oauth2Client,
    });

    const timeMin = buildRomeIso(date, 0, 0, 0);
    const timeMax = buildRomeIso(date, 23, 59, 59);

    interface TargetCalendar {
      id: string;
      name: string;
    }

    let targetCalendars: TargetCalendar[] = [
      { id: "primary", name: "Principale" },
    ];

    try {
      const calListRes = await calendar.calendarList.list({
        minAccessRole: "reader",
        maxResults: 50,
      });
      const listed = (calListRes.data.items ?? []).filter(
        (cal) =>
          Boolean(cal.id) &&
          cal.selected !== false &&
          !cal.hidden &&
          !cal.deleted
      );
      if (listed.length > 0) {
        targetCalendars = listed.map((cal) => ({
          id: cal.id!,
          name: cal.primary ? "Principale" : (cal.summaryOverride || cal.summary || cal.id!),
        }));
      }
    } catch {
      // Fall back to primary calendar if calendarList query fails
    }

    const [calendarFetches, icalEvents] = await Promise.all([
      Promise.allSettled(
        targetCalendars.map(async (cal) => {
          const response = await calendar.events.list({
            calendarId: cal.id,
            timeMin,
            timeMax,
            singleEvents: true,
            orderBy: "startTime",
            timeZone,
          });
          return { cal, items: response.data.items ?? [] };
        })
      ),
      icalEventsPromise,
    ]);

    await handle.flushPendingPersistence();

    const googleEvents: CalendarEventSummary[] = [];

    for (const outcome of calendarFetches) {
      if (outcome.status !== "fulfilled") {
        if (isInvalidGrantError(outcome.reason)) {
          throw outcome.reason;
        }
        continue;
      }

      const { cal, items } = outcome.value;
      for (const item of items) {
        const startRaw = item.start?.dateTime ?? item.start?.date;
        if (!startRaw) {
          continue;
        }

        const summary = item.summary ?? "(Untitled)";
        const isAllDay = !item.start?.dateTime && Boolean(item.start?.date);
        const startIso = isAllDay
          ? buildRomeIso(date, 0, 0)
          : (item.start?.dateTime ?? buildRomeIso(date, 0, 0));
        const endIso = isAllDay
          ? buildRomeIso(date, 23, 59)
          : (item.end?.dateTime ?? item.end?.date ?? buildRomeIso(date, 23, 59));

        googleEvents.push({
          id: `${cal.id}-${item.id ?? `${startIso}-${summary}`}`,
          summary,
          startIso,
          endIso,
          ...(item.location ? { location: item.location } : {}),
          isLifeOS: summary.startsWith("[LifeOS]"),
          calendarName: cal.name,
          source: "google",
        });
      }
    }

    return {
      connected: true,
      events: deduplicateAndSortEvents([...googleEvents, ...icalEvents]),
    };
  } catch (err) {
    if (isInvalidGrantError(err)) {
      await clearStoredGoogleTokens();
      const icalEvents = await icalEventsPromise;
      return { connected: false, events: deduplicateAndSortEvents(icalEvents) };
    }
    throw err;
  }
}

export async function insertLifeOSEvents(
  events: ProposedCalendarEvent[]
): Promise<{ insertedIds: string[] }> {
  if (!isGoogleOAuthConfigured()) {
    throw new GoogleCalendarAuthError(
      "Google Calendar OAuth is not configured on this server."
    );
  }

  let handle: AuthenticatedClientHandle | null = null;

  try {
    handle = await getAuthenticatedOAuth2Client();
    if (!handle) {
      throw new GoogleCalendarAuthError(
        "Google Calendar is not connected. Please connect your account first."
      );
    }

    const tz = getUserTimeZone();
    const calendar = google.calendar({
      version: "v3",
      auth: handle.oauth2Client,
    });

    const insertedIds: string[] = [];

    for (const ev of events) {
      const summary = ev.title.startsWith("[LifeOS]")
        ? ev.title
        : `[LifeOS] ${ev.title}`;

      const response = await calendar.events.insert({
        calendarId: "primary",
        requestBody: {
          summary,
          description: ev.description,
          colorId: CATEGORY_COLOR_ID[ev.category],
          start: { dateTime: ev.startIso, timeZone: tz },
          end: { dateTime: ev.endIso, timeZone: tz },
          reminders: {
            useDefault: false,
            overrides: [{ method: "popup", minutes: 15 }],
          },
        },
      });

      if (response.data.id) {
        insertedIds.push(response.data.id);
      }
    }

    await handle.flushPendingPersistence();

    return { insertedIds };
  } catch (err) {
    if (isInvalidGrantError(err)) {
      await clearStoredGoogleTokens();
      throw new GoogleCalendarAuthError(
        "Google Calendar authorization was revoked or expired. Please reconnect."
      );
    }
    throw err;
  }
}
