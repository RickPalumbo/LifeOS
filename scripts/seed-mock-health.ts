import path from "node:path";
import dotenv from "dotenv";
import { getSupabaseAdminClient } from "../src/lib/supabase/server";
import {
  buildRomeIso,
  getTodayDateString,
  shiftDateString,
  toRomeIso,
} from "../src/lib/time";
import type {
  BiometricsDailyRow,
  NutritionLogRow,
  WorkoutLogRow,
} from "../src/types/lifeos";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

interface TrainingDayTemplate {
  distanceKm: number;
  trainingLoadAu: number;
  sleepTotalMin: number;
  restingHr: number;
  hrvRmssd: number;
  caloriesKcal: number;
}

const WEEKLY_PATTERN: readonly TrainingDayTemplate[] = [
  // Mon: Rest / Mobility
  {
    distanceKm: 0,
    trainingLoadAu: 0,
    sleepTotalMin: 465,
    restingHr: 49,
    hrvRmssd: 68,
    caloriesKcal: 2180,
  },
  // Tue: Easy aerobic run
  {
    distanceKm: 8.2,
    trainingLoadAu: 295,
    sleepTotalMin: 445,
    restingHr: 50,
    hrvRmssd: 64,
    caloriesKcal: 2420,
  },
  // Wed: Threshold / Half-marathon pace intervals
  {
    distanceKm: 11.4,
    trainingLoadAu: 510,
    sleepTotalMin: 430,
    restingHr: 51,
    hrvRmssd: 59,
    caloriesKcal: 2620,
  },
  // Thu: Recovery jog / Rest
  {
    distanceKm: 6.0,
    trainingLoadAu: 190,
    sleepTotalMin: 420,
    restingHr: 51,
    hrvRmssd: 58,
    caloriesKcal: 2310,
  },
  // Fri: Easy base run
  {
    distanceKm: 8.8,
    trainingLoadAu: 320,
    sleepTotalMin: 455,
    restingHr: 49,
    hrvRmssd: 66,
    caloriesKcal: 2460,
  },
  // Sat: Rest before long run
  {
    distanceKm: 0,
    trainingLoadAu: 0,
    sleepTotalMin: 480,
    restingHr: 48,
    hrvRmssd: 72,
    caloriesKcal: 2290,
  },
  // Sun: Long run
  {
    distanceKm: 15.5,
    trainingLoadAu: 620,
    sleepTotalMin: 440,
    restingHr: 52,
    hrvRmssd: 56,
    caloriesKcal: 2740,
  },
];

function buildSeedRows(): {
  biometrics: Array<Omit<BiometricsDailyRow, "id">>;
  nutrition: Array<Omit<NutritionLogRow, "id">>;
  workouts: Array<Omit<WorkoutLogRow, "id">>;
} {
  const today = getTodayDateString();
  const nowIso = new Date().toISOString();
  const biometrics: Array<Omit<BiometricsDailyRow, "id">> = [];
  const nutrition: Array<Omit<NutritionLogRow, "id">> = [];
  const workouts: Array<Omit<WorkoutLogRow, "id">> = [];

  for (let offset = -27; offset <= 0; offset += 1) {
    const date = shiftDateString(today, offset);
    const idx = ((offset + 27) % WEEKLY_PATTERN.length + WEEKLY_PATTERN.length) % WEEKLY_PATTERN.length;
    const template = WEEKLY_PATTERN[idx];
    if (!template) {
      throw new Error(`Missing weekly template for index ${idx}`);
    }

    const weekIndex = Math.floor((offset + 27) / 7);
    const weightKg = Number((72.1 - weekIndex * 0.25 + (idx % 3) * 0.1).toFixed(2));

    if (offset === -1) {
      // Yesterday: high-load long run + sleep drop + elevated RHR to exercise acute fatigue penalty
      const sleepTotalMin = 310;
      biometrics.push({
        date,
        sleep_total_min: sleepTotalMin,
        sleep_deep_min: Math.round(sleepTotalMin * 0.18),
        sleep_rem_min: Math.round(sleepTotalMin * 0.2),
        sleep_efficiency: 84.5,
        resting_hr: 54,
        hrv_rmssd: 46.5,
        weight_kg: weightKg,
        training_load_au: 680,
        distance_km: 14,
        updated_at: nowIso,
      });

      workouts.push({
        date,
        type: "RUNNING",
        duration_min: 78,
        distance_km: 14,
        avg_hr: 162,
        perceived_exertion: 8.7,
        training_load_au: 680,
        performed_at: buildRomeIso(date, 18, 10),
        notes: "Lungo progressivo Parco Lambro — sensazione fatica finale",
        source: "health_connect",
      });

      nutrition.push({
        date,
        calories_kcal: 2680,
        carbs_g: 365,
        protein_g: 132,
        fat_g: 74,
        water_ml: 2850,
        last_meal_at: buildRomeIso(date, 20, 15),
        updated_at: nowIso,
      });
      continue;
    }

    if (offset === 0) {
      // Today: depressed sleep, elevated RHR, and recent meal within the last 30 min for Digestive Lock testing
      const sleepTotalMin = 345;
      const recentMealIso = toRomeIso(new Date(Date.now() - 30 * 60_000));
      biometrics.push({
        date,
        sleep_total_min: sleepTotalMin,
        sleep_deep_min: Math.round(sleepTotalMin * 0.19),
        sleep_rem_min: Math.round(sleepTotalMin * 0.21),
        sleep_efficiency: 86.0,
        resting_hr: 55,
        hrv_rmssd: 48.0,
        weight_kg: weightKg,
        training_load_au: 0,
        distance_km: 0,
        updated_at: nowIso,
      });

      nutrition.push({
        date,
        calories_kcal: 980,
        carbs_g: 135,
        protein_g: 58,
        fat_g: 24,
        water_ml: 1200,
        last_meal_at: recentMealIso,
        updated_at: nowIso,
      });
      continue;
    }

    // Prior 26 days: coherent half-marathon build baseline
    const sleepTotalMin = Math.min(
      490,
      Math.max(390, template.sleepTotalMin + ((offset % 3) - 1) * 8)
    );
    const sleepDeepMin = Math.round(sleepTotalMin * 0.2);
    const sleepRemMin = Math.round(sleepTotalMin * 0.22);
    const sleepEfficiency = Number((88 + ((offset + 27) % 7)).toFixed(1));
    const restingHr = Math.min(54, Math.max(48, template.restingHr));
    const hrvRmssd = Number((template.hrvRmssd + (weekIndex - 1) * 1.2).toFixed(1));

    const caloriesKcal = template.caloriesKcal;
    const proteinG = Number((weightKg * 1.85).toFixed(1));
    const fatG = Number((weightKg * 0.85).toFixed(1));
    const carbsG = Math.max(
      120,
      Number(((caloriesKcal - proteinG * 4 - fatG * 9) / 4).toFixed(1))
    );
    const waterMl = template.distanceKm > 0 ? 2700 : 2200;
    const mealHour = offset % 2 === 0 ? 20 : 13;
    const mealMinute = offset % 2 === 0 ? 15 : 10;

    biometrics.push({
      date,
      sleep_total_min: sleepTotalMin,
      sleep_deep_min: sleepDeepMin,
      sleep_rem_min: sleepRemMin,
      sleep_efficiency: sleepEfficiency,
      resting_hr: restingHr,
      hrv_rmssd: hrvRmssd,
      weight_kg: weightKg,
      training_load_au: template.trainingLoadAu,
      distance_km: template.distanceKm,
      updated_at: nowIso,
    });

    if (template.distanceKm > 0) {
      const paceMinPerKm =
        template.distanceKm >= 14
          ? 5.65
          : template.distanceKm >= 11
            ? 5.25
            : 5.75;
      const durationMin = Math.round(template.distanceKm * paceMinPerKm);
      const avgHr =
        template.distanceKm >= 11 ? 158 : template.distanceKm >= 8 ? 148 : 139;
      const perceivedExertion = Number(
        (template.trainingLoadAu / Math.max(1, durationMin)).toFixed(1)
      );

      workouts.push({
        date,
        type: "RUNNING",
        duration_min: durationMin,
        distance_km: template.distanceKm,
        avg_hr: avgHr,
        perceived_exertion: Math.min(10, Math.max(3, perceivedExertion)),
        training_load_au: template.trainingLoadAu,
        performed_at: buildRomeIso(date, 7, 30),
        notes:
          template.distanceKm >= 14
            ? "Lungo domenicale aerobico"
            : template.distanceKm >= 11
              ? "Ritmo gara mezza maratona (~5:25/km)"
              : "Fondo lento rigenerante",
        source: "health_connect",
      });
    }

    nutrition.push({
      date,
      calories_kcal: caloriesKcal,
      carbs_g: carbsG,
      protein_g: proteinG,
      fat_g: fatG,
      water_ml: waterMl,
      last_meal_at: buildRomeIso(date, mealHour, mealMinute),
      updated_at: nowIso,
    });
  }

  return { biometrics, nutrition, workouts };
}

async function main(): Promise<void> {
  const supabase = getSupabaseAdminClient();
  const { biometrics, nutrition, workouts } = buildSeedRows();
  const oldestDate = biometrics[0]?.date ?? getTodayDateString();

  const { error: bioError } = await supabase
    .from("biometrics_daily")
    .upsert(biometrics, { onConflict: "date" });

  if (bioError) {
    throw new Error(`Failed to upsert biometrics_daily: ${bioError.message}`);
  }

  const { error: nutError } = await supabase
    .from("nutrition_logs")
    .upsert(nutrition, { onConflict: "date" });

  if (nutError) {
    throw new Error(`Failed to upsert nutrition_logs: ${nutError.message}`);
  }

  const { error: delWorkoutsErr } = await supabase
    .from("workouts_log")
    .delete()
    .eq("source", "health_connect")
    .gte("date", oldestDate);

  if (delWorkoutsErr) {
    throw new Error(`Failed to clean workouts_log: ${delWorkoutsErr.message}`);
  }

  if (workouts.length > 0) {
    const { error: workError } = await supabase
      .from("workouts_log")
      .insert(workouts);

    if (workError) {
      throw new Error(`Failed to insert workouts_log: ${workError.message}`);
    }
  }

  console.log(
    `Seeded ${biometrics.length} biometrics_daily, ${nutrition.length} nutrition_logs, and ${workouts.length} workouts_log rows ending ${getTodayDateString()}.`
  );
}

main().catch((err: unknown) => {
  console.error("Health seed failed:", err);
  process.exit(1);
});
