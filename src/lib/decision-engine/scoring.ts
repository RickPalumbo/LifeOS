import { addMinutesIso, shiftDateString } from "@/lib/time";
import type {
  BiometricsDailyRow,
  CandidateSlot,
  DecisionStateVector,
  MaxAllowedIntensity,
  NutritionBalance,
  NutritionLogRow,
  ReadinessBreakdown,
  WeatherSummary,
} from "@/types/lifeos";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Calculates the 0-100 deterministic daily readiness score from sleep,
 * resting heart rate vs. trailing 14-day baseline, and yesterday's acute load.
 */
export function calculateReadinessScore(params: {
  today: BiometricsDailyRow;
  history14d: BiometricsDailyRow[];
  yesterday?: BiometricsDailyRow | null;
}): { readinessScore: number; breakdown: ReadinessBreakdown } {
  const { today, history14d, yesterday = null } = params;

  const priorRows = history14d
    .filter((row) => row.date !== today.date)
    .slice(0, 14);
  const baselineRows = priorRows.length > 0 ? priorRows : [today];

  const sleepBaselineRows = baselineRows.filter((row) => row.sleep_total_min > 0);
  const muSleep =
    sleepBaselineRows.length > 0
      ? sleepBaselineRows.reduce((sum, row) => sum + row.sleep_total_min, 0) /
        sleepBaselineRows.length
      : today.sleep_total_min;

  const rhrBaselineRows = baselineRows.filter((row) => row.resting_hr > 0);
  const muRhr =
    rhrBaselineRows.length > 0
      ? rhrBaselineRows.reduce((sum, row) => sum + row.resting_hr, 0) /
        rhrBaselineRows.length
      : today.resting_hr;

  const rawSleepComponent =
    muSleep > 0 ? clamp((today.sleep_total_min / muSleep) * 45, 0, 50) : 0;

  const rawRhrComponent =
    today.resting_hr <= 0 || muRhr <= 0
      ? 35
      : today.resting_hr <= muRhr
        ? 45 + Math.min(5, (muRhr - today.resting_hr) * 2.5)
        : Math.max(0, 45 - (today.resting_hr - muRhr) * 6);

  const yesterdayDistanceKm = yesterday?.distance_km ?? 0;
  const yesterdayTrainingLoadAu = yesterday?.training_load_au ?? 0;
  const fatiguePenalty =
    yesterday !== null &&
    (yesterdayDistanceKm > 12 || yesterdayTrainingLoadAu > 600)
      ? 15
      : 0;

  const readinessScore = Math.round(
    clamp(rawSleepComponent + rawRhrComponent - fatiguePenalty, 0, 100)
  );

  return {
    readinessScore,
    breakdown: {
      sleepComponent: roundTo(rawSleepComponent, 2),
      rhrComponent: roundTo(rawRhrComponent, 2),
      fatiguePenalty,
      avgSleep14dMin: Math.round(muSleep),
      avgRhr14dBpm: roundTo(muRhr, 1),
      todaySleepMin: today.sleep_total_min,
      todayRhrBpm: today.resting_hr,
      yesterdayDistanceKm,
      yesterdayTrainingLoadAu,
    },
  };
}

/**
 * Calculates the Acute:Chronic Workload Ratio (ACWR) over the trailing 7 and 28 days.
 */
export function calculateAcwr(last28Days: BiometricsDailyRow[]): {
  acwr: number;
  acuteLoad7d: number;
  chronicLoad28d: number;
} {
  if (last28Days.length === 0) {
    return { acwr: 1.0, acuteLoad7d: 0, chronicLoad28d: 0 };
  }

  const sortedDesc = [...last28Days].sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  const latestDate = sortedDesc[0]!.date;
  const cutoff7d = shiftDateString(latestDate, -6);
  const cutoff28d = shiftDateString(latestDate, -27);

  const rows28d = sortedDesc.filter(
    (row) => row.date <= latestDate && row.date >= cutoff28d
  );
  const rows7d = rows28d.filter((row) => row.date >= cutoff7d);

  const acuteLoad7d = roundTo(
    rows7d.reduce((sum, row) => sum + row.training_load_au, 0),
    2
  );
  const total28d = rows28d.reduce((sum, row) => sum + row.training_load_au, 0);
  const chronicLoad28d = roundTo(total28d / 4, 2);

  const acwr =
    chronicLoad28d > 0 ? Number((acuteLoad7d / chronicLoad28d).toFixed(2)) : 1.0;

  return {
    acwr,
    acuteLoad7d,
    chronicLoad28d,
  };
}

/**
 * Applies hard physiological guardrails to determine the maximum allowed training intensity.
 */
export function determineMaxAllowedIntensity(
  readinessScore: number,
  acwr: number
): MaxAllowedIntensity {
  if (acwr > 1.35 || readinessScore < 50) {
    return "REST_OR_RECOVERY";
  }
  if (readinessScore >= 75 && acwr >= 0.8 && acwr <= 1.2) {
    return "QUALITY_RUN";
  }
  return "EASY_RUN";
}

const PLANNED_DISTANCE_BY_INTENSITY: Record<MaxAllowedIntensity, number> = {
  QUALITY_RUN: 12,
  EASY_RUN: 8,
  REST_OR_RECOVERY: 0,
};

/**
 * Computes daily calorie and macronutrient targets adjusted for the allowed run intensity,
 * subtracting any nutrition already logged today.
 */
export function calculateNutritionBalance(params: {
  weightKg: number;
  maxAllowedIntensity: MaxAllowedIntensity;
  nutrition: NutritionLogRow | null;
}): NutritionBalance {
  const { weightKg, maxAllowedIntensity, nutrition } = params;
  const plannedDistanceKm = PLANNED_DISTANCE_BY_INTENSITY[maxAllowedIntensity];

  const baseKcal = Math.round(weightKg * 31);
  const estimatedRunKcal = Math.round(weightKg * plannedDistanceKm * 1.03);
  const targetCaloriesKcal = baseKcal + estimatedRunKcal;
  const targetProteinG = Math.round(weightKg * 1.8);
  const targetFatG = Math.round(weightKg * 0.8);
  const targetCarbsG = Math.max(
    0,
    Math.round((targetCaloriesKcal - targetProteinG * 4 - targetFatG * 9) / 4)
  );

  const consumedCaloriesKcal = nutrition?.calories_kcal ?? 0;
  const consumedCarbsG = nutrition?.carbs_g ?? 0;
  const consumedProteinG = nutrition?.protein_g ?? 0;
  const consumedFatG = nutrition?.fat_g ?? 0;
  const waterMl = nutrition?.water_ml ?? 0;

  return {
    weightKg,
    baseKcal,
    estimatedRunKcal,
    targetCaloriesKcal,
    targetCarbsG,
    targetProteinG,
    targetFatG,
    consumedCaloriesKcal,
    consumedCarbsG,
    consumedProteinG,
    consumedFatG,
    remainingCaloriesKcal: Math.max(
      0,
      Math.round(targetCaloriesKcal - consumedCaloriesKcal)
    ),
    remainingCarbsG: Math.max(0, roundTo(targetCarbsG - consumedCarbsG, 1)),
    remainingProteinG: Math.max(
      0,
      roundTo(targetProteinG - consumedProteinG, 1)
    ),
    remainingFatG: Math.max(0, roundTo(targetFatG - consumedFatG, 1)),
    waterMl,
  };
}

/**
 * Adds a 90-minute post-meal digestive buffer in Europe/Rome timezone.
 */
export function computeDigestiveLockUntil(
  lastMealAt: string | null
): string | null {
  if (!lastMealAt) {
    return null;
  }
  return addMinutesIso(lastMealAt, 90);
}

/**
 * Convenience assembler combining deterministic scoring, candidate slots, and weather
 * into the complete DecisionStateVector passed to the AI synthesizer.
 */
export function buildDecisionStateVector(params: {
  date: string;
  today: BiometricsDailyRow;
  last28Days: BiometricsDailyRow[];
  nutrition: NutritionLogRow | null;
  candidateSlots: CandidateSlot[];
  weatherSummary: WeatherSummary;
}): DecisionStateVector {
  const {
    date,
    today,
    last28Days,
    nutrition,
    candidateSlots,
    weatherSummary,
  } = params;

  const yesterdayDate = shiftDateString(date, -1);
  const cutoff14d = shiftDateString(date, -14);

  const rowsUpToToday = last28Days.some((row) => row.date === today.date)
    ? last28Days.filter((row) => row.date <= date)
    : [today, ...last28Days.filter((row) => row.date <= date)];

  const history14d = rowsUpToToday
    .filter((row) => row.date < date && row.date >= cutoff14d)
    .sort((a, b) => b.date.localeCompare(a.date));

  const yesterday =
    rowsUpToToday.find((row) => row.date === yesterdayDate) ?? null;

  const { readinessScore, breakdown } = calculateReadinessScore({
    today,
    history14d,
    yesterday,
  });

  const { acwr, acuteLoad7d, chronicLoad28d } = calculateAcwr(rowsUpToToday);
  const maxAllowedIntensity = determineMaxAllowedIntensity(
    readinessScore,
    acwr
  );
  const nutritionBalance = calculateNutritionBalance({
    weightKg: today.weight_kg,
    maxAllowedIntensity,
    nutrition,
  });
  const digestiveLockUntil = computeDigestiveLockUntil(
    nutrition?.last_meal_at ?? null
  );

  return {
    date,
    readinessScore,
    readinessBreakdown: breakdown,
    maxAllowedIntensity,
    acwr,
    acuteLoad7d,
    chronicLoad28d,
    nutritionBalance,
    digestiveLockUntil,
    candidateSlots,
    weatherSummary,
  };
}
