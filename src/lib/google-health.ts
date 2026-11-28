import {
  clearStoredGoogleTokens,
  getAuthenticatedOAuth2Client,
  getGrantedGoogleScopes,
  GoogleCalendarAuthError,
  hasGoogleHealthScope,
  isInvalidGrantError,
} from "@/lib/google-calendar";
import { computeSingleWorkoutLoad } from "@/lib/health/load";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { getTodayDateString, shiftDateString, toRomeIso } from "@/lib/time";
import { syncAndMatchActiveTrainingPlan } from "@/lib/training-plan/matcher";
import type {
  BiometricsDailyRow,
  GoogleHealthSyncResult,
  WorkoutLogRow,
} from "@/types/lifeos";

const GOOGLE_HEALTH_BASE_URL =
  "https://health.googleapis.com/v4/users/me/dataTypes";
const MAX_PAGES = 10;

export class GoogleHealthScopeError extends Error {
  readonly status = 403;
  constructor(message: string) {
    super(message);
    this.name = "GoogleHealthScopeError";
  }
}

export interface RawGoogleHealthDataPoint {
  interval?: {
    startTime?: string;
    endTime?: string;
  };
  sampleTime?: string;
  sleep?: {
    durationMillis?: string | number;
    stages?: Array<{
      stageType?: string;
      interval?: { startTime?: string; endTime?: string };
    }>;
  };
  dailyRestingHeartRate?: {
    beatsPerMinute?: number;
  };
  weight?: {
    grams?: number;
    kilograms?: number;
  };
  exercise?: {
    exerciseType?: string;
    displayName?: string;
    metricsSummary?: {
      activeDurationMillis?: string | number;
      distanceMillimeters?: string | number;
      heartRateSummary?: {
        averageBeatsPerMinute?: number;
      };
    };
  };
}

export interface ParsedGoogleHealthDayPatch {
  date: string;
  sleep_total_min?: number;
  sleep_deep_min?: number;
  sleep_rem_min?: number;
  resting_hr?: number;
  weight_kg?: number;
}

function toRomeDateFromIso(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return toRomeIso(d).slice(0, 10);
}

function getDurationMinutes(startIso?: string, endIso?: string): number {
  if (!startIso || !endIso) return 0;
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return 0;
  }
  return Math.round((endMs - startMs) / 60_000);
}

function mapExerciseType(rawType?: string): string {
  const upper = (rawType ?? "RUNNING").toUpperCase();
  if (upper.includes("RUN")) return "RUNNING";
  if (upper.includes("BIK") || upper.includes("CYCL")) return "CYCLING";
  if (upper.includes("WALK")) return "WALKING";
  if (upper.includes("STRENGTH") || upper.includes("WEIGHT")) return "STRENGTH";
  if (upper.includes("YOGA") || upper.includes("STRETCH")) return "MOBILITY";
  return "RUNNING";
}

function getPointDate(pt: RawGoogleHealthDataPoint): string | null {
  return (
    toRomeDateFromIso(pt.interval?.endTime) ??
    toRomeDateFromIso(pt.sampleTime) ??
    toRomeDateFromIso(pt.interval?.startTime)
  );
}

/**
 * Pure parser mapping raw Google Health API v4 dataPoints (sleep, daily-resting-heart-rate,
 * weight, exercise) into per-day biometrics patches and WorkoutLogRow entries.
 */
export function parseGoogleHealthPayloads(params: {
  sleepPoints: RawGoogleHealthDataPoint[];
  rhrPoints: RawGoogleHealthDataPoint[];
  weightPoints: RawGoogleHealthDataPoint[];
  exercisePoints: RawGoogleHealthDataPoint[];
}): {
  dayPatches: ParsedGoogleHealthDayPatch[];
  workouts: Array<Omit<WorkoutLogRow, "id">>;
} {
  const patchMap = new Map<string, ParsedGoogleHealthDayPatch>();

  const getOrCreatePatch = (date: string): ParsedGoogleHealthDayPatch => {
    const existing = patchMap.get(date);
    if (existing) return existing;
    const created: ParsedGoogleHealthDayPatch = { date };
    patchMap.set(date, created);
    return created;
  };

  for (const pt of params.sleepPoints) {
    const wakeDate =
      toRomeDateFromIso(pt.interval?.endTime) ??
      toRomeDateFromIso(pt.sampleTime);
    if (!wakeDate) continue;

    const durationMillis = Number(pt.sleep?.durationMillis ?? 0);
    const totalMin =
      durationMillis > 0
        ? Math.round(durationMillis / 60_000)
        : getDurationMinutes(pt.interval?.startTime, pt.interval?.endTime);

    if (totalMin <= 0) continue;

    let deepMin = 0;
    let remMin = 0;
    for (const stage of pt.sleep?.stages ?? []) {
      const stageMin = getDurationMinutes(
        stage.interval?.startTime,
        stage.interval?.endTime
      );
      const st = (stage.stageType ?? "").toUpperCase();
      if (st.includes("DEEP")) deepMin += stageMin;
      if (st.includes("REM")) remMin += stageMin;
    }

    const patch = getOrCreatePatch(wakeDate);
    patch.sleep_total_min = (patch.sleep_total_min ?? 0) + totalMin;
    patch.sleep_deep_min = (patch.sleep_deep_min ?? 0) + deepMin;
    patch.sleep_rem_min = (patch.sleep_rem_min ?? 0) + remMin;
  }

  for (const pt of params.rhrPoints) {
    const date =
      toRomeDateFromIso(pt.sampleTime) ??
      toRomeDateFromIso(pt.interval?.startTime);
    const bpm = Number(pt.dailyRestingHeartRate?.beatsPerMinute ?? 0);
    if (!date || !Number.isFinite(bpm) || bpm < 25 || bpm > 200) continue;
    const patch = getOrCreatePatch(date);
    patch.resting_hr = Math.round(bpm);
  }

  for (const pt of params.weightPoints) {
    const date =
      toRomeDateFromIso(pt.sampleTime) ??
      toRomeDateFromIso(pt.interval?.startTime);
    if (!date) continue;
    const kg =
      pt.weight?.kilograms !== undefined
        ? Number(pt.weight.kilograms)
        : pt.weight?.grams !== undefined
          ? Number(pt.weight.grams) / 1000
          : 0;
    if (!Number.isFinite(kg) || kg < 30 || kg > 250) continue;
    const patch = getOrCreatePatch(date);
    patch.weight_kg = Number(kg.toFixed(2));
  }

  const workouts: Array<Omit<WorkoutLogRow, "id">> = [];
  for (const pt of params.exercisePoints) {
    const startIso = pt.interval?.startTime ?? pt.sampleTime;
    const date = toRomeDateFromIso(startIso);
    if (!date || !startIso) continue;

    const activeMs = Number(
      pt.exercise?.metricsSummary?.activeDurationMillis ?? 0
    );
    const durationMin =
      activeMs > 0
        ? Math.max(1, Math.round(activeMs / 60_000))
        : Math.max(
            1,
            getDurationMinutes(pt.interval?.startTime, pt.interval?.endTime)
          );

    const distanceMm = Number(
      pt.exercise?.metricsSummary?.distanceMillimeters ?? 0
    );
    const distanceKm =
      distanceMm > 0 ? Number((distanceMm / 1_000_000).toFixed(2)) : 0;

    const avgHr = Math.round(
      Number(
        pt.exercise?.metricsSummary?.heartRateSummary?.averageBeatsPerMinute ?? 0
      )
    );
    const type = mapExerciseType(pt.exercise?.exerciseType);
    const trainingLoadAu = computeSingleWorkoutLoad({
      durationMin,
      distanceKm,
      avgHr,
      perceivedExertion: 0,
    });

    workouts.push({
      date,
      type,
      duration_min: durationMin,
      distance_km: distanceKm,
      avg_hr: avgHr,
      perceived_exertion: 0,
      training_load_au: trainingLoadAu,
      performed_at: startIso,
      notes: pt.exercise?.displayName ?? "Sincronizzato da Google Health API",
      source: "health_connect",
    });

    getOrCreatePatch(date);
  }

  return {
    dayPatches: [...patchMap.values()].sort((a, b) =>
      a.date.localeCompare(b.date)
    ),
    workouts,
  };
}

interface GoogleRpcErrorDetail {
  reason?: string;
  metadata?: {
    activationUrl?: string;
    consumer?: string;
  };
}

interface GoogleErrorResponse {
  error?: {
    message?: string;
    status?: string;
    details?: GoogleRpcErrorDetail[];
  };
}

async function parseGoogleHealthError(
  response: Response,
  dataType: string
): Promise<{ warning: string; serviceDisabledUrl?: string }> {
  let serviceDisabledUrl: string | undefined;
  let detailMsg = "";

  try {
    const body = (await response.json()) as GoogleErrorResponse;
    detailMsg = body.error?.message ?? "";
    const disabledDetail = body.error?.details?.find(
      (d) => d.reason === "SERVICE_DISABLED"
    );
    if (disabledDetail) {
      serviceDisabledUrl =
        disabledDetail.metadata?.activationUrl ||
        "https://console.cloud.google.com/apis/library/health.googleapis.com";
    }
  } catch {
    // Non-JSON error body
  }

  if (serviceDisabledUrl) {
    return {
      warning: `Google Health API non abilitata sul progetto Google Cloud. Abilitala su: ${serviceDisabledUrl}`,
      serviceDisabledUrl,
    };
  }

  if (response.status === 403 || response.status === 404) {
    return {
      warning: detailMsg
        ? `Google Health '${dataType}': ${detailMsg}`
        : `Google Health '${dataType}' non autorizzato (HTTP ${response.status}).`,
    };
  }

  return {
    warning: `Errore lettura '${dataType}' da Google Health (HTTP ${response.status}).`,
  };
}

async function fetchGoogleHealthDataType(
  accessToken: string,
  dataType: string,
  startDate: string,
  endDate: string
): Promise<{
  points: RawGoogleHealthDataPoint[];
  warning?: string;
  serviceDisabledUrl?: string;
}> {
  const startIsoUtc = `${startDate}T00:00:00Z`;
  const filterExpr = `interval.start_time >= "${startIsoUtc}"`;
  const allPoints: RawGoogleHealthDataPoint[] = [];

  let useFilter = true;
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ page_size: "100" });
    if (useFilter) {
      params.set("filter", filterExpr);
    }
    if (pageToken) {
      params.set("page_token", pageToken);
    }

    const url = `${GOOGLE_HEALTH_BASE_URL}/${encodeURIComponent(dataType)}/dataPoints?${params.toString()}`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });

    if (!response.ok) {
      // Sample-based types (e.g. weight / daily-resting-heart-rate) may reject interval.start_time filter
      if (response.status === 400 && useFilter && page === 0) {
        useFilter = false;
        page -= 1;
        continue;
      }

      const parsedErr = await parseGoogleHealthError(response, dataType);
      return {
        points: allPoints,
        warning: parsedErr.warning,
        serviceDisabledUrl: parsedErr.serviceDisabledUrl,
      };
    }

    const json = (await response.json()) as {
      dataPoints?: RawGoogleHealthDataPoint[];
      nextPageToken?: string;
    };

    const batch = json.dataPoints ?? [];
    for (const pt of batch) {
      const ptDate = getPointDate(pt);
      if (!ptDate || (ptDate >= startDate && ptDate <= endDate)) {
        allPoints.push(pt);
      }
    }

    if (!json.nextPageToken || batch.length === 0) {
      break;
    }
    pageToken = json.nextPageToken;
  }

  return { points: allPoints };
}

export async function syncGoogleHealthData(
  options: number | { days?: number } = 90
): Promise<GoogleHealthSyncResult> {
  const rawDays = typeof options === "number" ? options : (options.days ?? 90);
  const days = Math.min(365, Math.max(7, Math.round(rawDays)));

  const scopes = await getGrantedGoogleScopes();
  if (!hasGoogleHealthScope(scopes)) {
    throw new GoogleHealthScopeError(
      "Permessi Google Health non ancora concessi. Clicca su 'Collega Google Health'."
    );
  }

  const handle = await getAuthenticatedOAuth2Client();
  if (!handle) {
    throw new GoogleCalendarAuthError("Account Google non connesso.");
  }

  let accessToken = "";
  try {
    const tokenRes = await handle.oauth2Client.getAccessToken();
    accessToken = tokenRes.token ?? "";
  } catch (err) {
    if (isInvalidGrantError(err)) {
      await clearStoredGoogleTokens();
      throw new GoogleCalendarAuthError(
        "Sessione Google scaduta o revocata. Ricollega il tuo account."
      );
    }
    throw err;
  }

  if (!accessToken) {
    throw new GoogleCalendarAuthError("Token Google mancante.");
  }

  await handle.flushPendingPersistence();

  const today = getTodayDateString();
  const startDate = shiftDateString(today, -(days - 1));

  const [sleepRes, rhrRes, weightRes, exerciseRes] = await Promise.all([
    fetchGoogleHealthDataType(accessToken, "sleep", startDate, today),
    fetchGoogleHealthDataType(
      accessToken,
      "daily-resting-heart-rate",
      startDate,
      today
    ),
    fetchGoogleHealthDataType(accessToken, "weight", startDate, today),
    fetchGoogleHealthDataType(accessToken, "exercise", startDate, today),
  ]);

  const disabledUrl =
    sleepRes.serviceDisabledUrl ??
    rhrRes.serviceDisabledUrl ??
    weightRes.serviceDisabledUrl ??
    exerciseRes.serviceDisabledUrl;

  if (
    disabledUrl &&
    sleepRes.points.length === 0 &&
    rhrRes.points.length === 0 &&
    weightRes.points.length === 0 &&
    exerciseRes.points.length === 0
  ) {
    throw new GoogleHealthScopeError(
      `Google Health API disabilitata sul tuo progetto Google Cloud. Abilitala qui e attendi 1 minuto: ${disabledUrl}`
    );
  }

  const warnings = Array.from(
    new Set(
      [
        sleepRes.warning,
        rhrRes.warning,
        weightRes.warning,
        exerciseRes.warning,
      ].filter((w): w is string => Boolean(w))
    )
  );

  const { dayPatches, workouts } = parseGoogleHealthPayloads({
    sleepPoints: sleepRes.points,
    rhrPoints: rhrRes.points,
    weightPoints: weightRes.points,
    exercisePoints: exerciseRes.points,
  });

  const supabase = getSupabaseAdminClient();
  const { data: existingBioData } = await supabase
    .from("biometrics_daily")
    .select("*")
    .gte("date", startDate)
    .lte("date", today);

  const existingByDate = new Map<string, BiometricsDailyRow>();
  for (const row of (existingBioData ?? []) as BiometricsDailyRow[]) {
    existingByDate.set(row.date, row);
  }

  const workoutsByDate = new Map<string, Array<Omit<WorkoutLogRow, "id">>>();
  for (const w of workouts) {
    const list = workoutsByDate.get(w.date) ?? [];
    list.push(w);
    workoutsByDate.set(w.date, list);
  }

  if (workouts.length > 0) {
    const affectedDates = [...workoutsByDate.keys()];
    await supabase
      .from("workouts_log")
      .delete()
      .eq("source", "health_connect")
      .in("date", affectedDates);

    await supabase.from("workouts_log").insert(workouts);
  }

  const upsertRows: Array<Omit<BiometricsDailyRow, "id">> = [];
  const nowIso = new Date().toISOString();

  for (const patch of dayPatches) {
    const prev = existingByDate.get(patch.date);
    const dayWorkouts = workoutsByDate.get(patch.date);
    const dayDist =
      dayWorkouts && dayWorkouts.length > 0
        ? Number(
            dayWorkouts.reduce((s, w) => s + w.distance_km, 0).toFixed(2)
          )
        : Number(prev?.distance_km ?? 0);
    const dayLoad =
      dayWorkouts && dayWorkouts.length > 0
        ? Number(
            dayWorkouts.reduce((s, w) => s + w.training_load_au, 0).toFixed(2)
          )
        : Number(prev?.training_load_au ?? 0);

    upsertRows.push({
      date: patch.date,
      sleep_total_min:
        patch.sleep_total_min ?? Number(prev?.sleep_total_min ?? 0),
      sleep_deep_min: patch.sleep_deep_min ?? Number(prev?.sleep_deep_min ?? 0),
      sleep_rem_min: patch.sleep_rem_min ?? Number(prev?.sleep_rem_min ?? 0),
      sleep_efficiency: Number(prev?.sleep_efficiency ?? 88),
      resting_hr: patch.resting_hr ?? Number(prev?.resting_hr ?? 52),
      hrv_rmssd: prev?.hrv_rmssd ?? null,
      weight_kg: patch.weight_kg ?? Number(prev?.weight_kg ?? 71.5),
      training_load_au: dayLoad,
      distance_km: dayDist,
      updated_at: nowIso,
    });
  }

  if (upsertRows.length > 0) {
    const { error: upsertErr } = await supabase
      .from("biometrics_daily")
      .upsert(upsertRows, { onConflict: "date" });

    if (upsertErr) {
      throw new Error(
        `Errore salvataggio dati Google Health: ${upsertErr.message}`
      );
    }
  }

  if (workouts.length > 0) {
    try {
      await syncAndMatchActiveTrainingPlan();
    } catch {
      // Matching failure must not break health sync response
    }
  }

  return {
    ok: true,
    syncedDays: upsertRows.length,
    syncedWorkouts: workouts.length,
    daysRequested: days,
    dateRange: {
      from: startDate,
      to: today,
    },
    warnings,
  };
}
