import { computeSingleWorkoutLoad } from "@/lib/health/load";
import { HealthSyncPayloadSchema } from "@/lib/schemas/lifeos.schema";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { getTodayDateString, getUserTimeZone, toRomeIso } from "@/lib/time";
import { syncAndMatchActiveTrainingPlan } from "@/lib/training-plan/matcher";
import type {
  BiometricsDailyRow,
  NutritionLogRow,
  WorkoutLogRow,
} from "@/types/lifeos";

export type PartialBiometricsDay = Partial<Omit<BiometricsDailyRow, "id">> & {
  date: string;
};

export type PartialNutritionDay = Partial<Omit<NutritionLogRow, "id">> & {
  date: string;
};

export interface NormalizedHealthImport {
  dayBiometrics: PartialBiometricsDay[];
  dayNutrition: PartialNutritionDay[];
  workouts: Array<Omit<WorkoutLogRow, "id">>;
}

export interface PersistHealthImportResult {
  syncedDays: number;
  syncedWorkouts: number;
  syncedNutritionDays: number;
  matchedPlanSessions: number;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): UnknownRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

function pickNumber(obj: UnknownRecord, keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === "string" && val.trim().length > 0) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

function pickString(obj: UnknownRecord, keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function toRomeDateString(rawDateOrIso: string | null | undefined): string | null {
  if (!rawDateOrIso) return null;
  const trimmed = rawDateOrIso.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  // Fitbit RHR export format "MM/DD/YY HH:mm:ss"
  const usMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{2})(?:\s|$)/);
  if (usMatch?.[1] && usMatch[2] && usMatch[3]) {
    return `20${usMatch[3]}-${usMatch[1]}-${usMatch[2]}`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: getUserTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);
}

const ANDROIDX_EXERCISE_CODE_MAP: Record<string, string> = {
  "56": "RUNNING",
  "57": "RUNNING",
  "79": "WALKING",
  "37": "WALKING",
  "8": "CYCLING",
  "9": "CYCLING",
  "70": "STRENGTH",
  "80": "STRENGTH",
  "13": "STRENGTH",
  "16": "STRENGTH",
  "83": "MOBILITY",
  "78": "MOBILITY",
  "51": "MOBILITY",
  "73": "SWIMMING",
  "74": "SWIMMING",
};

function mapWorkoutType(rawType: string | null, fallbackNotes?: string | null): string {
  const trimmedCode = (rawType ?? "").trim();
  const mappedCode = ANDROIDX_EXERCISE_CODE_MAP[trimmedCode];
  if (mappedCode) {
    return mappedCode;
  }

  const combined = `${rawType ?? ""} ${fallbackNotes ?? ""}`.trim();
  const upper = (combined || "RUNNING").toUpperCase();
  if (
    upper.includes("RUN") ||
    upper.includes("CORSA") ||
    upper.includes("JOG") ||
    upper.includes("TREADMILL")
  ) {
    return "RUNNING";
  }
  if (upper.includes("WALK") || upper.includes("CAMMIN") || upper.includes("HIKE")) {
    return "WALKING";
  }
  if (upper.includes("BIKE") || upper.includes("CYCL") || upper.includes("BICI")) {
    return "CYCLING";
  }
  if (upper.includes("STRENGTH") || upper.includes("WEIGHT") || upper.includes("FORZA")) {
    return "STRENGTH";
  }
  if (upper.includes("YOGA") || upper.includes("MOBIL") || upper.includes("STRETCH")) {
    return "MOBILITY";
  }
  if (upper.includes("SWIM") || upper.includes("NUOT")) {
    return "SWIMMING";
  }
  return (rawType ?? "RUNNING").toUpperCase().slice(0, 40) || "RUNNING";
}

function getOrCreateBioDay(
  map: Map<string, PartialBiometricsDay>,
  date: string
): PartialBiometricsDay {
  const existing = map.get(date);
  if (existing) return existing;
  const created: PartialBiometricsDay = { date };
  map.set(date, created);
  return created;
}

function getOrCreateNutritionDay(
  map: Map<string, PartialNutritionDay>,
  date: string
): PartialNutritionDay {
  const existing = map.get(date);
  if (existing) return existing;
  const created: PartialNutritionDay = { date };
  map.set(date, created);
  return created;
}

function parseSleepStagesMinutes(stagesRaw: unknown): {
  deepMin: number;
  remMin: number;
  awakeMin: number;
  asleepStageMin: number;
  hasLightOrSleeping: boolean;
} {
  let deepMin = 0;
  let remMin = 0;
  let awakeMin = 0;
  let asleepStageMin = 0;
  let hasLightOrSleeping = false;

  for (const stage of asArray(stagesRaw)) {
    const rawStage =
      stage.stage ?? stage.stage_type ?? stage.stageType ?? stage.type ?? stage.level;
    const kind = (
      typeof rawStage === "number" && Number.isFinite(rawStage)
        ? String(Math.trunc(rawStage))
        : typeof rawStage === "string"
          ? rawStage
          : ""
    )
      .trim()
      .toUpperCase();
    const explicitMin = pickNumber(stage, ["minutes", "durationMin", "duration_minutes"]);
    const explicitSec = pickNumber(stage, ["duration_seconds", "durationSeconds"]);
    const startStr = pickString(stage, ["start_time", "startTime", "dateTime"]);
    const endStr = pickString(stage, ["end_time", "endTime"]);
    let mins = explicitMin ?? (explicitSec !== null ? explicitSec / 60 : 0);

    if (mins <= 0 && startStr && endStr) {
      const sMs = Date.parse(startStr);
      const eMs = Date.parse(endStr);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
        mins = (eMs - sMs) / 60000;
      }
    }

    if (mins <= 0) continue;
    if (kind.includes("DEEP") || kind === "5") {
      deepMin += mins;
      asleepStageMin += mins;
    } else if (kind.includes("REM") || kind === "6") {
      remMin += mins;
      asleepStageMin += mins;
    } else if (
      kind === "1" ||
      kind === "3" ||
      kind === "7" ||
      kind.includes("AWAKE") ||
      kind.includes("OUT_OF_BED")
    ) {
      awakeMin += mins;
    } else if (
      kind === "4" ||
      kind === "2" ||
      kind.includes("LIGHT") ||
      kind.includes("SLEEP")
    ) {
      asleepStageMin += mins;
      hasLightOrSleeping = true;
    } else {
      asleepStageMin += mins;
    }
  }

  return {
    deepMin: Math.round(deepMin),
    remMin: Math.round(remMin),
    awakeMin: Math.round(awakeMin),
    asleepStageMin: Math.round(asleepStageMin),
    hasLightOrSleeping,
  };
}

function processSleepRecord(
  record: UnknownRecord,
  bioMap: Map<string, PartialBiometricsDay>,
  sleepHasStagesByDate?: Map<string, boolean>
): void {
  const endStr = pickString(record, [
    "session_end_time",
    "sessionEndTime",
    "end_time",
    "endTime",
    "dateOfSleep",
    "date",
    "time",
  ]);
  const startStr = pickString(record, ["start_time", "startTime"]);
  const date = toRomeDateString(endStr ?? startStr);
  if (!date) return;

  // Fitbit Takeout sleep fields
  const fitbitMinutesAsleep = pickNumber(record, ["minutesAsleep"]);
  const fitbitDurationMs = pickNumber(record, ["duration"]);
  const durationSec = pickNumber(record, ["durationSeconds", "duration_seconds"]);
  const durationMin = pickNumber(record, ["durationMin", "totalMinutes", "sleep_total_min"]);

  let sessionDurationMin =
    fitbitMinutesAsleep ??
    durationMin ??
    (durationSec !== null ? durationSec / 60 : null) ??
    (fitbitDurationMs !== null ? fitbitDurationMs / 60000 : null);

  if (sessionDurationMin === null && startStr && endStr) {
    const sMs = Date.parse(startStr);
    const eMs = Date.parse(endStr);
    if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
      sessionDurationMin = (eMs - sMs) / 60000;
    }
  }

  const stageStats = parseSleepStagesMinutes(record.stages);

  let deepMin = stageStats.deepMin;
  let remMin = stageStats.remMin;

  // Fitbit Takeout nested levels.summary.{deep,rem}.minutes
  if (isRecord(record.levels) && isRecord(record.levels.summary)) {
    const summary = record.levels.summary;
    if (isRecord(summary.deep)) {
      deepMin = Math.round(pickNumber(summary.deep, ["minutes"]) ?? deepMin);
    }
    if (isRecord(summary.rem)) {
      remMin = Math.round(pickNumber(summary.rem, ["minutes"]) ?? remMin);
    }
  }

  let resolvedTotal = 0;
  if (fitbitMinutesAsleep !== null) {
    resolvedTotal = Math.round(fitbitMinutesAsleep);
  } else if (stageStats.hasLightOrSleeping && stageStats.asleepStageMin > 0) {
    resolvedTotal = stageStats.asleepStageMin;
  } else if (
    sessionDurationMin !== null &&
    stageStats.awakeMin > 0 &&
    sessionDurationMin > stageStats.awakeMin
  ) {
    resolvedTotal = Math.round(sessionDurationMin - stageStats.awakeMin);
  } else {
    resolvedTotal = Math.round(sessionDurationMin ?? stageStats.asleepStageMin);
  }
  if (resolvedTotal <= 0) return;

  const explicitEfficiency = pickNumber(record, ["efficiency", "sleep_efficiency"]);
  const computedEfficiency =
    explicitEfficiency ??
    (sessionDurationMin !== null &&
    sessionDurationMin > 0 &&
    (stageStats.hasLightOrSleeping || stageStats.awakeMin > 0)
      ? (resolvedTotal / sessionDurationMin) * 100
      : 88);
  const day = getOrCreateBioDay(bioMap, date);
  const existingTotal = day.sleep_total_min ?? 0;
  const hasRealStages =
    deepMin > 0 || remMin > 0 || stageStats.hasLightOrSleeping;
  const prevHadStages = sleepHasStagesByDate?.get(date) ?? false;

  const shouldReplace =
    existingTotal <= 0 ||
    (hasRealStages && !prevHadStages) ||
    (hasRealStages === prevHadStages && resolvedTotal >= existingTotal);

  if (shouldReplace) {
    day.sleep_total_min = resolvedTotal;
    day.sleep_deep_min = deepMin;
    day.sleep_rem_min = remMin;
    day.sleep_efficiency = Number(
      Math.min(100, Math.max(0, computedEfficiency)).toFixed(1)
    );
    sleepHasStagesByDate?.set(date, hasRealStages);
  }
}

interface DailyNumericAggregate {
  sum: number;
  count: number;
}

function processRestingHrRecord(
  record: UnknownRecord,
  bioMap: Map<string, PartialBiometricsDay>,
  rhrAggByDate?: Map<string, DailyNumericAggregate>
): void {
  const dateStr = pickString(record, ["time", "dateTime", "date", "start_time"]);
  const date = toRomeDateString(dateStr);
  if (!date) return;

  let bpm = pickNumber(record, [
    "beats_per_minute",
    "beatsPerMinute",
    "bpm",
    "resting_hr",
    "restingHeartRate",
  ]);
  if (bpm === null && isRecord(record.value)) {
    bpm = pickNumber(record.value, ["value", "beatsPerMinute", "bpm"]);
  }
  if (bpm === null || bpm < 25 || bpm > 200) return;

  const day = getOrCreateBioDay(bioMap, date);
  if (rhrAggByDate) {
    const prev = rhrAggByDate.get(date) ?? { sum: 0, count: 0 };
    rhrAggByDate.set(date, { sum: prev.sum + bpm, count: prev.count + 1 });
    return;
  }
  day.resting_hr = Math.round(bpm);
}

function processHrvRecord(
  record: UnknownRecord,
  bioMap: Map<string, PartialBiometricsDay>,
  hrvAggByDate?: Map<string, DailyNumericAggregate>
): void {
  const date = toRomeDateString(
    pickString(record, ["time", "dateTime", "date", "start_time"])
  );
  if (!date) return;

  const rmssd =
    pickNumber(record, [
      "rmssd_millis",
      "rmssdMillis",
      "heart_rate_variability_millis",
      "heartRateVariabilityMillis",
      "hrv_rmssd",
      "rmssd",
      "avg",
      "value",
    ]) ?? (isRecord(record.value) ? pickNumber(record.value, ["dailyRmssd", "rmssd"]) : null);

  if (rmssd === null || rmssd <= 0 || rmssd > 300) return;
  const day = getOrCreateBioDay(bioMap, date);
  if (hrvAggByDate) {
    const prev = hrvAggByDate.get(date) ?? { sum: 0, count: 0 };
    hrvAggByDate.set(date, { sum: prev.sum + rmssd, count: prev.count + 1 });
    return;
  }
  day.hrv_rmssd = Number(rmssd.toFixed(1));
}

function processWeightRecord(
  record: UnknownRecord,
  bioMap: Map<string, PartialBiometricsDay>
): void {
  const date = toRomeDateString(
    pickString(record, ["time", "date", "dateTime", "start_time"])
  );
  if (!date) return;

  let weightKg = pickNumber(record, [
    "in_kilograms",
    "inKilograms",
    "kilograms",
    "weight_kg",
    "weightKg",
    "weight",
  ]);
  if (weightKg === null && isRecord(record.weight)) {
    weightKg = pickNumber(record.weight, ["in_kilograms", "inKilograms", "kilograms", "value"]);
  }
  if (weightKg === null || weightKg < 25 || weightKg > 300) return;

  // Fitbit Takeout weight sometimes stores lbs when weight > 150 unless metric unit specified
  const unit = pickString(record, ["unit"]);
  if (unit?.toLowerCase() === "lbs" || unit?.toLowerCase() === "lb") {
    weightKg = weightKg * 0.45359237;
  }

  const day = getOrCreateBioDay(bioMap, date);
  day.weight_kg = Number(weightKg.toFixed(1));
}

function processDistanceRecord(
  record: UnknownRecord,
  distanceByDate: Map<string, number>
): void {
  const date = toRomeDateString(
    pickString(record, ["start_time", "startTime", "time", "date"])
  );
  if (!date) return;

  let km = pickNumber(record, ["distanceKm", "distance_km", "in_kilometers", "kilometers"]);
  if (km === null) {
    const meters =
      pickNumber(record, ["in_meters", "inMeters", "meters", "distance_meters"]) ??
      (isRecord(record.distance)
        ? pickNumber(record.distance, ["in_meters", "inMeters", "meters"])
        : null);
    if (meters !== null) {
      km = meters / 1000;
    }
  }
  if (km === null || km <= 0) return;
  distanceByDate.set(date, Number(((distanceByDate.get(date) ?? 0) + km).toFixed(2)));
}

function processHydrationRecord(
  record: UnknownRecord,
  nutritionMap: Map<string, PartialNutritionDay>
): void {
  const date = toRomeDateString(
    pickString(record, ["start_time", "startTime", "time", "date"])
  );
  if (!date) return;

  let ml = pickNumber(record, ["in_milliliters", "inMilliliters", "milliliters", "waterMl", "water_ml"]);
  if (ml === null && isRecord(record.volume)) {
    ml = pickNumber(record.volume, ["in_milliliters", "inMilliliters", "milliliters"]);
  }
  if (ml === null) {
    const liters =
      pickNumber(record, ["in_liters", "inLiters", "liters"]) ??
      (isRecord(record.volume) ? pickNumber(record.volume, ["in_liters", "inLiters"]) : null);
    if (liters !== null) ml = liters * 1000;
  }
  if (ml === null || ml <= 0) return;

  const day = getOrCreateNutritionDay(nutritionMap, date);
  day.water_ml = Math.round((day.water_ml ?? 0) + ml);
}

function processNutritionRecord(
  record: UnknownRecord,
  nutritionMap: Map<string, PartialNutritionDay>
): void {
  const timeStr = pickString(record, [
    "end_time",
    "endTime",
    "start_time",
    "startTime",
    "time",
    "date",
  ]);
  const date = toRomeDateString(timeStr);
  if (!date) return;

  const calories = pickNumber(record, ["calories", "calories_kcal", "caloriesKcal"]);
  const protein = pickNumber(record, ["protein_grams", "proteinGrams", "protein_g"]);
  const carbs = pickNumber(record, ["carbs_grams", "carbsGrams", "carbs_g"]);
  const fat = pickNumber(record, ["fat_grams", "fatGrams", "fat_g"]);

  const hasPositive = [calories, protein, carbs, fat].some(
    (val) => val !== null && val > 0
  );
  if (!hasPositive) return;

  const day = getOrCreateNutritionDay(nutritionMap, date);
  if (calories !== null && calories > 0) {
    day.calories_kcal = Math.round((day.calories_kcal ?? 0) + calories);
  }
  if (protein !== null && protein > 0) {
    day.protein_g = Math.round((day.protein_g ?? 0) + protein);
  }
  if (carbs !== null && carbs > 0) {
    day.carbs_g = Math.round((day.carbs_g ?? 0) + carbs);
  }
  if (fat !== null && fat > 0) {
    day.fat_g = Math.round((day.fat_g ?? 0) + fat);
  }

  if (timeStr) {
    const parsedTime = new Date(timeStr);
    if (!Number.isNaN(parsedTime.getTime())) {
      const candidateIso = toRomeIso(parsedTime);
      if (!day.last_meal_at || candidateIso > day.last_meal_at) {
        day.last_meal_at = candidateIso;
      }
    }
  }
}

function processExerciseRecord(
  record: UnknownRecord,
  workouts: Array<Omit<WorkoutLogRow, "id">>
): void {
  const startStr = pickString(record, [
    "start_time",
    "startTime",
    "performed_at",
    "performedAt",
    "time",
    "date",
  ]);
  const endStr = pickString(record, ["end_time", "endTime"]);
  const date = toRomeDateString(startStr ?? endStr);
  if (!date) return;

  const activeSec = pickNumber(record, [
    "active_duration_seconds",
    "activeDurationSeconds",
    "duration_seconds",
    "durationSeconds",
  ]);
  const activeMs = pickNumber(record, ["activeDuration", "duration"]);
  const durationMinRaw = pickNumber(record, ["durationMin", "duration_min"]);

  let durationMin =
    durationMinRaw ??
    (activeSec !== null ? activeSec / 60 : null) ??
    (activeMs !== null ? (activeMs > 1000 ? activeMs / 60000 : activeMs) : null);

  if ((durationMin === null || durationMin <= 0) && startStr && endStr) {
    const sMs = Date.parse(startStr);
    const eMs = Date.parse(endStr);
    if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
      durationMin = (eMs - sMs) / 60000;
    }
  }

  if (durationMin === null || durationMin <= 0) return;
  const roundedDur = Math.max(1, Number(durationMin.toFixed(1)));

  let distanceKm =
    pickNumber(record, ["distanceKm", "distance_km", "in_kilometers"]) ??
    ((): number | null => {
      const m = pickNumber(record, ["distance_meters", "distanceMeters", "in_meters", "meters"]);
      return m !== null ? m / 1000 : null;
    })();

  if (distanceKm === null) {
    const fitbitDist = pickNumber(record, ["distance"]);
    const unit = pickString(record, ["distanceUnit", "distance_unit"])?.toLowerCase();
    if (fitbitDist !== null) {
      if (unit === "mile" || unit === "miles") {
        distanceKm = fitbitDist * 1.60934;
      } else if (unit === "meter" || unit === "meters" || unit === "m") {
        distanceKm = fitbitDist / 1000;
      } else {
        distanceKm = fitbitDist;
      }
    }
  }

  const avgHr = Math.round(
    pickNumber(record, [
      "avg_heart_rate_bpm",
      "avgHeartRateBpm",
      "avgHr",
      "avg_hr",
      "averageHeartRate",
      "average_heart_rate",
    ]) ?? 145
  );
  const rpe = pickNumber(record, ["perceivedExertion", "perceived_exertion", "rpe"]) ?? 0;
  const safeDist = Number((distanceKm ?? 0).toFixed(2));
  let rawType = pickString(record, ["exercise_type", "exerciseType", "activityName", "type"]);
  if (rawType === null) {
    const numericType = pickNumber(record, ["exercise_type", "exerciseType", "activityName", "type"]);
    if (numericType !== null) {
      rawType = String(numericType);
    }
  }
  const notes = pickString(record, ["title", "notes"]);
  const type = mapWorkoutType(rawType, notes);
  const performedDate = startStr ? new Date(startStr) : null;
  const performedAt =
    performedDate && !Number.isNaN(performedDate.getTime())
      ? toRomeIso(performedDate)
      : `${date}T08:00:00+01:00`;

  workouts.push({
    date,
    type,
    duration_min: roundedDur,
    distance_km: safeDist,
    avg_hr: Math.min(230, Math.max(0, avgHr)),
    perceived_exertion: Number(Math.min(10, Math.max(0, rpe)).toFixed(1)),
    training_load_au: computeSingleWorkoutLoad({
      durationMin: roundedDur,
      distanceKm: safeDist,
      avgHr,
      perceivedExertion: rpe,
    }),
    performed_at: performedAt,
    notes,
    source: "health_connect",
  });
}

function classifyLooseArrayItem(
  item: UnknownRecord,
  bioMap: Map<string, PartialBiometricsDay>,
  nutritionMap: Map<string, PartialNutritionDay>,
  workouts: Array<Omit<WorkoutLogRow, "id">>,
  distanceByDate: Map<string, number>,
  sleepHasStagesByDate?: Map<string, boolean>,
  rhrAggByDate?: Map<string, DailyNumericAggregate>,
  hrvAggByDate?: Map<string, DailyNumericAggregate>
): void {
  if (
    "session_end_time" in item ||
    "minutesAsleep" in item ||
    "dateOfSleep" in item ||
    "stages" in item ||
    "levels" in item
  ) {
    processSleepRecord(item, bioMap, sleepHasStagesByDate);
    return;
  }
  if ("activityName" in item || "exercise_type" in item || "exerciseType" in item || "activeDuration" in item) {
    processExerciseRecord(item, workouts);
    return;
  }
  if ("resting_hr" in item || "restingHeartRate" in item || ("dateTime" in item && isRecord(item.value) && "value" in item.value)) {
    processRestingHrRecord(item, bioMap, rhrAggByDate);
    return;
  }
  if ("weight" in item || "in_kilograms" in item || "inKilograms" in item || "weight_kg" in item) {
    processWeightRecord(item, bioMap);
    return;
  }
  if (
    "rmssd_millis" in item ||
    "hrv_rmssd" in item ||
    "heart_rate_variability_millis" in item
  ) {
    processHrvRecord(item, bioMap, hrvAggByDate);
    return;
  }
  if ("in_milliliters" in item || "waterMl" in item) {
    processHydrationRecord(item, nutritionMap);
    return;
  }
  if ("in_meters" in item || "distance_km" in item) {
    processDistanceRecord(item, distanceByDate);
  }
}

function normalizeBucketKey(key: string): string {
  return key.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

/**
 * Returns true if the payload looks like a connectivity/test ping from HC Webhook.
 */
export function isWebhookTestPing(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  const eventVal = pickString(raw, ["event", "type", "action", "kind", "message"])?.toLowerCase() ?? "";
  if (
    raw.test === true ||
    raw.ping === true ||
    eventVal === "test" ||
    eventVal === "ping" ||
    eventVal.includes("test webhook") ||
    eventVal.includes("connection check")
  ) {
    return true;
  }
  return false;
}

/**
 * Parses payloads from HC Webhook (`mcnaveen/health-connect-webhook`, Free & Pro),
 * Fitbit / Google Takeout JSON files, or LifeOS native HealthSyncPayload.
 */
export function parseUniversalHealthPayload(raw: unknown): NormalizedHealthImport {
  const bioMap = new Map<string, PartialBiometricsDay>();
  const nutritionMap = new Map<string, PartialNutritionDay>();
  const workouts: Array<Omit<WorkoutLogRow, "id">> = [];
  const distanceByDate = new Map<string, number>();
  const sleepHasStagesByDate = new Map<string, boolean>();
  const rhrAggByDate = new Map<string, DailyNumericAggregate>();
  const hrvAggByDate = new Map<string, DailyNumericAggregate>();

  // 1. Native LifeOS HealthSyncPayload
  const nativeParsed = HealthSyncPayloadSchema.safeParse(raw);
  if (nativeParsed.success) {
    const p = nativeParsed.data;
    bioMap.set(p.date, {
      date: p.date,
      sleep_total_min: p.sleep.totalMinutes,
      sleep_deep_min: p.sleep.deepMinutes,
      sleep_rem_min: p.sleep.remMinutes,
      sleep_efficiency: p.sleep.efficiencyScore,
      resting_hr: p.heart.restingHr,
      hrv_rmssd: p.heart.hrvRmssd,
      weight_kg: p.body.weightKg,
    });
    nutritionMap.set(p.date, {
      date: p.date,
      calories_kcal: p.nutrition.caloriesKcal,
      carbs_g: p.nutrition.carbsG,
      protein_g: p.nutrition.proteinG,
      fat_g: p.nutrition.fatG,
      water_ml: p.nutrition.waterMl,
      last_meal_at: p.nutrition.lastMealTimestamp,
    });
    for (const w of p.workouts) {
      workouts.push({
        date: p.date,
        type: mapWorkoutType(w.type),
        duration_min: w.durationMin,
        distance_km: w.distanceKm,
        avg_hr: Math.round(w.avgHr),
        perceived_exertion: w.perceivedExertion,
        training_load_au: computeSingleWorkoutLoad(w),
        performed_at: w.timestamp,
        notes: null,
        source: "health_connect",
      });
    }
    return {
      dayBiometrics: [...bioMap.values()],
      dayNutrition: [...nutritionMap.values()],
      workouts,
    };
  }

  // 2. Top-level array (e.g. Fitbit / Google Takeout JSON file)
  if (Array.isArray(raw)) {
    for (const item of asArray(raw)) {
      classifyLooseArrayItem(
        item,
        bioMap,
        nutritionMap,
        workouts,
        distanceByDate,
        sleepHasStagesByDate,
        rhrAggByDate,
        hrvAggByDate
      );
    }
  } else if (isRecord(raw)) {
    // 3. Support `{ data: [...] }` or `{ records: [...] }` or typed `{ dataType/type, records/data: [...] }`
    const typedHint = normalizeBucketKey(
      pickString(raw, ["dataType", "data_type", "recordType", "record_type", "type"]) ?? ""
    );

    if (Array.isArray(raw.data) || Array.isArray(raw.records)) {
      const list = Array.isArray(raw.data) ? asArray(raw.data) : asArray(raw.records);
      for (const rec of list) {
        if (typedHint.includes("sleep")) {
          processSleepRecord(rec, bioMap, sleepHasStagesByDate);
        } else if (typedHint.includes("restingheartrate")) {
          processRestingHrRecord(rec, bioMap, rhrAggByDate);
        } else if (typedHint.includes("hrv") || typedHint.includes("variability")) {
          processHrvRecord(rec, bioMap, hrvAggByDate);
        } else if (typedHint.includes("weight")) {
          processWeightRecord(rec, bioMap);
        } else if (typedHint.includes("hydrat") || typedHint.includes("water")) {
          processHydrationRecord(rec, nutritionMap);
        } else if (typedHint.includes("nutrition")) {
          processNutritionRecord(rec, nutritionMap);
        } else if (typedHint.includes("exercise") || typedHint.includes("workout")) {
          processExerciseRecord(rec, workouts);
        } else if (typedHint.includes("distance")) {
          processDistanceRecord(rec, distanceByDate);
        } else {
          classifyLooseArrayItem(
            rec,
            bioMap,
            nutritionMap,
            workouts,
            distanceByDate,
            sleepHasStagesByDate,
            rhrAggByDate,
            hrvAggByDate
          );
        }
      }
    }

    // 4. HC Webhook envelope `{ data: { ... } }` or flat object with case/underscore-insensitive keys
    const container = isRecord(raw.data) ? raw.data : raw;
    const normalizedBuckets = new Map<string, UnknownRecord[]>();
    for (const [k, v] of Object.entries(container)) {
      const items = asArray(v);
      if (items.length === 0) continue;
      const nk = normalizeBucketKey(k);
      const prev = normalizedBuckets.get(nk) ?? [];
      normalizedBuckets.set(nk, [...prev, ...items]);
    }

    const collect = (keys: string[]): UnknownRecord[] => {
      const out: UnknownRecord[] = [];
      for (const key of keys) {
        const found = normalizedBuckets.get(normalizeBucketKey(key));
        if (found) out.push(...found);
      }
      return out;
    };

    for (const rec of collect(["sleep", "sleepsession", "sleepsessions", "sleeprecord"])) {
      processSleepRecord(rec, bioMap, sleepHasStagesByDate);
    }
    for (const rec of collect(["restingheartrate", "restingheartraterecord", "rhr"])) {
      processRestingHrRecord(rec, bioMap, rhrAggByDate);
    }
    for (const rec of collect([
      "heartratevariability",
      "heartratevariabilityrmssd",
      "heartratevariabilityrmssdrecord",
      "hrv",
    ])) {
      processHrvRecord(rec, bioMap, hrvAggByDate);
    }
    for (const rec of collect(["weight", "weights", "weightrecord", "bodyweight"])) {
      processWeightRecord(rec, bioMap);
    }
    for (const rec of collect(["distance", "distancerecord", "distances"])) {
      processDistanceRecord(rec, distanceByDate);
    }
    for (const rec of collect(["hydration", "hydrationrecord", "water"])) {
      processHydrationRecord(rec, nutritionMap);
    }
    for (const rec of collect(["nutrition", "nutritionrecord"])) {
      processNutritionRecord(rec, nutritionMap);
    }
    for (const rec of collect(["exercise", "exercisesession", "exercisesessions", "exerciserecord", "workouts"])) {
      processExerciseRecord(rec, workouts);
    }
  }

  for (const [d, agg] of rhrAggByDate.entries()) {
    const day = getOrCreateBioDay(bioMap, d);
    day.resting_hr = Math.round(agg.sum / agg.count);
  }
  for (const [d, agg] of hrvAggByDate.entries()) {
    const day = getOrCreateBioDay(bioMap, d);
    day.hrv_rmssd = Number((agg.sum / agg.count).toFixed(1));
  }

  // Pair daily distance records when a running workout has 0 distance
  for (const w of workouts) {
    if (w.type === "RUNNING" && w.distance_km === 0) {
      const dayDist = distanceByDate.get(w.date);
      if (dayDist && dayDist > 0) {
        w.distance_km = dayDist;
        w.training_load_au = computeSingleWorkoutLoad({
          durationMin: w.duration_min,
          distanceKm: w.distance_km,
          avgHr: w.avg_hr,
          perceivedExertion: w.perceived_exertion,
        });
      }
    }
  }

  // Ensure every workout date has a biometrics_daily entry carrying distance/load if needed
  for (const [d, km] of distanceByDate.entries()) {
    const hasRunForDay = workouts.some((w) => w.date === d);
    if (!hasRunForDay && km > 0) {
      const bio = getOrCreateBioDay(bioMap, d);
      bio.distance_km = km;
    }
  }

  return {
    dayBiometrics: [...bioMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    dayNutrition: [...nutritionMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    workouts,
  };
}

/**
 * Merges and persists normalized health records into Supabase without overwriting
 * unrelated metrics on the same date, then triggers Gemini training plan matching.
 */
export async function persistNormalizedHealthImport(
  imported: NormalizedHealthImport
): Promise<PersistHealthImportResult> {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase non è configurato sul server.");
  }

  const supabase = getSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  const allDates = Array.from(
    new Set([
      ...imported.dayBiometrics.map((b) => b.date),
      ...imported.workouts.map((w) => w.date),
    ])
  ).sort();

  const workoutDates = Array.from(new Set(imported.workouts.map((w) => w.date)));

  if (imported.workouts.length > 0 && workoutDates.length > 0) {
    const existingWorkoutsRes = await supabase
      .from("workouts_log")
      .select("id, date, type, performed_at")
      .eq("source", "health_connect")
      .in("date", workoutDates);

    const incomingKeys = new Set(
      imported.workouts.map(
        (w) => `${w.date}|${w.type}|${w.performed_at.slice(0, 16)}`
      )
    );
    const conflictingIds = (
      (existingWorkoutsRes.data ?? []) as Array<{
        id: string;
        date: string;
        type: string;
        performed_at: string;
      }>
    )
      .filter((row) =>
        incomingKeys.has(
          `${row.date}|${row.type}|${String(row.performed_at ?? "").slice(0, 16)}`
        )
      )
      .map((row) => row.id)
      .filter(Boolean);

    if (conflictingIds.length > 0) {
      await supabase.from("workouts_log").delete().in("id", conflictingIds);
    }

    const { error: wInsertErr } = await supabase
      .from("workouts_log")
      .insert(imported.workouts);

    if (wInsertErr) {
      throw new Error(`Errore salvataggio allenamenti: ${wInsertErr.message}`);
    }
  }

  let syncedDays = 0;
  if (allDates.length > 0) {
    const [existingBioRes, allWorkoutsForDatesRes, latestWeightRes] =
      await Promise.all([
        supabase.from("biometrics_daily").select("*").in("date", allDates),
        supabase
          .from("workouts_log")
          .select("date, distance_km, training_load_au")
          .in("date", allDates),
        supabase
          .from("biometrics_daily")
          .select("weight_kg")
          .gt("weight_kg", 0)
          .order("date", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    const latestRealWeightRow = latestWeightRes.data as {
      weight_kg: number;
    } | null;
    const latestRealWeightKg =
      latestRealWeightRow && Number(latestRealWeightRow.weight_kg) > 0
        ? Number(latestRealWeightRow.weight_kg)
        : null;

    const existingBioMap = new Map<string, BiometricsDailyRow>();
    for (const row of (existingBioRes.data ?? []) as BiometricsDailyRow[]) {
      existingBioMap.set(row.date, row);
    }

    const patchMap = new Map<string, PartialBiometricsDay>();
    for (const patch of imported.dayBiometrics) {
      patchMap.set(patch.date, patch);
    }

    const workoutTotalsByDate = new Map<string, { dist: number; load: number }>();
    for (const w of (allWorkoutsForDatesRes.data ?? []) as Array<{
      date: string;
      distance_km: number;
      training_load_au: number;
    }>) {
      const prev = workoutTotalsByDate.get(w.date) ?? { dist: 0, load: 0 };
      workoutTotalsByDate.set(w.date, {
        dist: Number((prev.dist + Number(w.distance_km)).toFixed(2)),
        load: Number((prev.load + Number(w.training_load_au)).toFixed(2)),
      });
    }

    const bioUpserts: Array<Omit<BiometricsDailyRow, "id">> = allDates.map(
      (date) => {
        const prev = existingBioMap.get(date);
        const patch = patchMap.get(date);
        const wTotals = workoutTotalsByDate.get(date);
        const prevTotalSleep = Number(prev?.sleep_total_min ?? 0);
        const prevRhr = Number(prev?.resting_hr ?? 0);
        const prevWeight = Number(prev?.weight_kg ?? 0);

        return {
          date,
          sleep_total_min: patch?.sleep_total_min ?? prevTotalSleep,
          sleep_deep_min:
            patch?.sleep_deep_min ?? Number(prev?.sleep_deep_min ?? 0),
          sleep_rem_min: patch?.sleep_rem_min ?? Number(prev?.sleep_rem_min ?? 0),
          sleep_efficiency:
            patch?.sleep_efficiency ??
            (prevTotalSleep > 0 ? Number(prev?.sleep_efficiency ?? 0) : 0),
          resting_hr: patch?.resting_hr ?? (prevRhr > 0 ? prevRhr : 0),
          hrv_rmssd:
            patch?.hrv_rmssd !== undefined
              ? patch.hrv_rmssd
              : prev?.hrv_rmssd ?? null,
          weight_kg:
            patch?.weight_kg ??
            (prevWeight > 0 ? prevWeight : latestRealWeightKg ?? 0),
          training_load_au:
            wTotals?.load ?? Number(prev?.training_load_au ?? 0),
          distance_km:
            wTotals?.dist ??
            Math.max(Number(prev?.distance_km ?? 0), patch?.distance_km ?? 0),
          updated_at: nowIso,
        };
      }
    );

    const { error: bioUpsertErr } = await supabase
      .from("biometrics_daily")
      .upsert(bioUpserts, { onConflict: "date" });

    if (bioUpsertErr) {
      throw new Error(
        `Errore salvataggio dati biometrici: ${bioUpsertErr.message}`
      );
    }
    syncedDays = bioUpserts.length;
  }

  let syncedNutritionDays = 0;
  if (imported.dayNutrition.length > 0) {
    const nutDates = imported.dayNutrition.map((n) => n.date);
    const { data: existingNutData } = await supabase
      .from("nutrition_logs")
      .select("*")
      .in("date", nutDates);

    const existingNutMap = new Map<string, NutritionLogRow>();
    for (const row of (existingNutData ?? []) as NutritionLogRow[]) {
      existingNutMap.set(row.date, row);
    }

    const nutUpserts: Array<Omit<NutritionLogRow, "id">> =
      imported.dayNutrition.map((patch) => {
        const prev = existingNutMap.get(patch.date);
        return {
          date: patch.date,
          calories_kcal:
            patch.calories_kcal ?? Number(prev?.calories_kcal ?? 0),
          carbs_g: patch.carbs_g ?? Number(prev?.carbs_g ?? 0),
          protein_g: patch.protein_g ?? Number(prev?.protein_g ?? 0),
          fat_g: patch.fat_g ?? Number(prev?.fat_g ?? 0),
          water_ml: patch.water_ml ?? Number(prev?.water_ml ?? 0),
          last_meal_at:
            patch.last_meal_at !== undefined
              ? patch.last_meal_at
              : prev?.last_meal_at ?? null,
          updated_at: nowIso,
        };
      });

    const { error: nutErr } = await supabase
      .from("nutrition_logs")
      .upsert(nutUpserts, { onConflict: "date" });

    if (nutErr) {
      throw new Error(`Errore salvataggio nutrizione: ${nutErr.message}`);
    }
    syncedNutritionDays = nutUpserts.length;
  }

  let matchedPlanSessions = 0;
  if (imported.workouts.length > 0) {
    try {
      const matched = await syncAndMatchActiveTrainingPlan();
      matchedPlanSessions = matched.matchedCount;
    } catch {
      // Non-fatal matching error
    }
  }

  return {
    syncedDays,
    syncedWorkouts: imported.workouts.length,
    syncedNutritionDays,
    matchedPlanSessions,
  };
}

export function mergeNormalizedImports(
  items: NormalizedHealthImport[]
): NormalizedHealthImport {
  const bioMap = new Map<string, PartialBiometricsDay>();
  const nutMap = new Map<string, PartialNutritionDay>();
  const workouts: Array<Omit<WorkoutLogRow, "id">> = [];

  for (const item of items) {
    for (const bio of item.dayBiometrics) {
      const prev = bioMap.get(bio.date) ?? { date: bio.date };
      bioMap.set(bio.date, { ...prev, ...bio });
    }
    for (const nut of item.dayNutrition) {
      const prev = nutMap.get(nut.date) ?? { date: nut.date };
      nutMap.set(nut.date, { ...prev, ...nut });
    }
    workouts.push(...item.workouts);
  }

  return {
    dayBiometrics: [...bioMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    dayNutrition: [...nutMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    workouts,
  };
}

export function buildEmptyDefaultDate(): string {
  return getTodayDateString();
}
