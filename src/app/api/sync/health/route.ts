import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  computeDailyWorkoutMetrics,
  computeSingleWorkoutLoad,
} from "@/lib/health/load";
import { HealthSyncPayloadSchema } from "@/lib/schemas/lifeos.schema";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { syncAndMatchActiveTrainingPlan } from "@/lib/training-plan/matcher";
import type {
  BiometricsDailyRow,
  NutritionLogRow,
  WorkoutLogRow,
} from "@/types/lifeos";

export const runtime = "nodejs";

function verifyBearerToken(
  authHeader: string | null,
  expectedApiKey: string
): boolean {
  if (!authHeader) {
    return false;
  }

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const providedToken = match?.[1]?.trim();
  if (!providedToken) {
    return false;
  }

  const providedBuf = Buffer.from(providedToken, "utf8");
  const expectedBuf = Buffer.from(expectedApiKey, "utf8");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const expectedApiKey = process.env.HEALTH_SYNC_API_KEY;
  if (!expectedApiKey) {
    return NextResponse.json(
      { error: "HEALTH_SYNC_API_KEY is not configured on the server." },
      { status: 500 }
    );
  }

  const authHeader = request.headers.get("authorization");
  if (!verifyBearerToken(authHeader, expectedApiKey)) {
    return NextResponse.json(
      { error: "Unauthorized: invalid or missing Bearer token." },
      { status: 401 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = HealthSyncPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  const { trainingLoadAu, distanceKm } = computeDailyWorkoutMetrics(
    payload.workouts
  );
  const nowIso = new Date().toISOString();

  const biometricsRecord: Omit<BiometricsDailyRow, "id"> = {
    date: payload.date,
    sleep_total_min: payload.sleep.totalMinutes,
    sleep_deep_min: payload.sleep.deepMinutes,
    sleep_rem_min: payload.sleep.remMinutes,
    sleep_efficiency: payload.sleep.efficiencyScore,
    resting_hr: payload.heart.restingHr,
    hrv_rmssd: payload.heart.hrvRmssd,
    weight_kg: payload.body.weightKg,
    training_load_au: trainingLoadAu,
    distance_km: distanceKm,
    updated_at: nowIso,
  };

  const nutritionRecord: Omit<NutritionLogRow, "id"> = {
    date: payload.date,
    calories_kcal: payload.nutrition.caloriesKcal,
    carbs_g: payload.nutrition.carbsG,
    protein_g: payload.nutrition.proteinG,
    fat_g: payload.nutrition.fatG,
    water_ml: payload.nutrition.waterMl,
    last_meal_at: payload.nutrition.lastMealTimestamp,
    updated_at: nowIso,
  };

  const workoutRows: Array<Omit<WorkoutLogRow, "id">> = payload.workouts.map(
    (w) => ({
      date: payload.date,
      type: w.type,
      duration_min: w.durationMin,
      distance_km: w.distanceKm,
      avg_hr: Math.round(w.avgHr),
      perceived_exertion: w.perceivedExertion,
      training_load_au: computeSingleWorkoutLoad(w),
      performed_at: w.timestamp,
      notes: null,
      source: "health_connect",
    })
  );

  try {
    const supabase = getSupabaseAdminClient();

    const [biometricsResult, nutritionResult] = await Promise.all([
      supabase
        .from("biometrics_daily")
        .upsert(biometricsRecord, { onConflict: "date" })
        .select()
        .single(),
      supabase
        .from("nutrition_logs")
        .upsert(nutritionRecord, { onConflict: "date" })
        .select()
        .single(),
    ]);

    if (biometricsResult.error) {
      return NextResponse.json(
        {
          error: "Failed to upsert biometrics_daily.",
          details: biometricsResult.error.message,
        },
        { status: 500 }
      );
    }

    if (nutritionResult.error) {
      return NextResponse.json(
        {
          error: "Failed to upsert nutrition_logs.",
          details: nutritionResult.error.message,
        },
        { status: 500 }
      );
    }

    const deleteExistingRes = await supabase
      .from("workouts_log")
      .delete()
      .eq("date", payload.date)
      .eq("source", "health_connect");

    if (deleteExistingRes.error) {
      return NextResponse.json(
        {
          error: "Failed to sync workouts_log.",
          details: deleteExistingRes.error.message,
        },
        { status: 500 }
      );
    }

    if (workoutRows.length > 0) {
      const insertWorkoutsRes = await supabase
        .from("workouts_log")
        .insert(workoutRows);

      if (insertWorkoutsRes.error) {
        return NextResponse.json(
          {
            error: "Failed to insert workouts_log.",
            details: insertWorkoutsRes.error.message,
          },
          { status: 500 }
        );
      }

      try {
        await syncAndMatchActiveTrainingPlan();
      } catch {
        // Non-fatal
      }
    }

    return NextResponse.json(
      {
        ok: true,
        date: payload.date,
        biometrics: biometricsResult.data,
        nutrition: nutritionResult.data,
        workoutsCount: workoutRows.length,
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected database error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
