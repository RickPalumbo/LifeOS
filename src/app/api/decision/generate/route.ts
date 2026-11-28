import { NextResponse } from "next/server";
import {
  buildDecisionStateVector,
  computeDigestiveLockUntil,
} from "@/lib/decision-engine/scoring";
import { findCandidateSlotsForDate } from "@/lib/decision-engine/slotFinder";
import { synthesizeDailyPlan } from "@/lib/decision-engine/synthesizer";
import { DecisionGenerateRequestSchema } from "@/lib/schemas/lifeos.schema";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import { adaptPlannedSession } from "@/lib/training-plan/adapter";
import { computeRecentPaceDelta } from "@/lib/training-plan/matcher";
import type {
  BiometricsDailyRow,
  DecisionGenerateResponse,
  NutritionLogRow,
  TrainingPlanRow,
  TrainingPlanSessionRow,
} from "@/types/lifeos";

export const dynamic = "force-dynamic";

function normalizeBiometricsRow(row: BiometricsDailyRow): BiometricsDailyRow {
  return {
    ...row,
    sleep_total_min: Number(row.sleep_total_min),
    sleep_deep_min: Number(row.sleep_deep_min),
    sleep_rem_min: Number(row.sleep_rem_min),
    sleep_efficiency: Number(row.sleep_efficiency),
    resting_hr: Number(row.resting_hr),
    hrv_rmssd: row.hrv_rmssd !== null ? Number(row.hrv_rmssd) : null,
    weight_kg: Number(row.weight_kg),
    training_load_au: Number(row.training_load_au),
    distance_km: Number(row.distance_km),
  };
}

function normalizeNutritionRow(row: NutritionLogRow): NutritionLogRow {
  return {
    ...row,
    calories_kcal: Number(row.calories_kcal),
    carbs_g: Number(row.carbs_g),
    protein_g: Number(row.protein_g),
    fat_g: Number(row.fat_g),
    water_ml: Number(row.water_ml),
  };
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        {
          error:
            "Supabase non è configurato sul server (.env.local mancante).",
        },
        { status: 503 }
      );
    }

    let rawBody: unknown = undefined;
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return NextResponse.json(
          { error: "Body JSON non valido." },
          { status: 400 }
        );
      }
    }

    const parsedRequest = DecisionGenerateRequestSchema.safeParse(rawBody);
    if (!parsedRequest.success) {
      return NextResponse.json(
        { error: "Parametri richiesta non validi." },
        { status: 400 }
      );
    }

    const date = parsedRequest.data?.date ?? getTodayDateString();
    const supabase = getSupabaseAdminClient();

    const [biometricsRes, nutritionRes] = await Promise.all([
      supabase
        .from("biometrics_daily")
        .select("*")
        .lte("date", date)
        .order("date", { ascending: false })
        .limit(28),
      supabase
        .from("nutrition_logs")
        .select("*")
        .eq("date", date)
        .maybeSingle(),
    ]);

    if (biometricsRes.error) {
      return NextResponse.json(
        { error: `Errore lettura biometrics_daily: ${biometricsRes.error.message}` },
        { status: 500 }
      );
    }

    if (nutritionRes.error) {
      return NextResponse.json(
        { error: `Errore lettura nutrition_logs: ${nutritionRes.error.message}` },
        { status: 500 }
      );
    }

    const biometricsRows = ((biometricsRes.data ?? []) as BiometricsDailyRow[]).map(
      normalizeBiometricsRow
    );
    const nutritionRow = nutritionRes.data
      ? normalizeNutritionRow(nutritionRes.data as NutritionLogRow)
      : null;
    const todayBiometrics =
      biometricsRows.find((row) => row.date === date) ?? null;

    if (!todayBiometrics) {
      return NextResponse.json(
        {
          error:
            "Nessun dato biometrico trovato per oggi. Sincronizza Health Connect o esegui il seed.",
        },
        { status: 422 }
      );
    }

    const digestiveLockUntil = computeDigestiveLockUntil(
      nutritionRow?.last_meal_at ?? null
    );

    const slotResult = await findCandidateSlotsForDate(date, digestiveLockUntil);

    const stateVector = buildDecisionStateVector({
      date,
      today: todayBiometrics,
      last28Days: biometricsRows,
      nutrition: nutritionRow,
      candidateSlots: slotResult.candidateSlots,
      weatherSummary: slotResult.weatherSummary,
    });

    // Attach active Gemini training plan session & adaptive adjustments if present
    try {
      const activePlanRes = await supabase
        .from("training_plans")
        .select("*")
        .eq("active", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const activePlan = (activePlanRes?.data ?? null) as TrainingPlanRow | null;
      if (activePlan) {
        const sessRes = await supabase
          .from("training_plan_sessions")
          .select("*")
          .eq("plan_id", activePlan.id)
          .order("date", { ascending: true });

        const sessions = ((sessRes?.data ?? []) as TrainingPlanSessionRow[]).map(
          (s) => ({
            ...s,
            target_distance_km: Number(s.target_distance_km),
            target_duration_min: Number(s.target_duration_min),
            actual_distance_km:
              s.actual_distance_km !== null
                ? Number(s.actual_distance_km)
                : null,
            pace_delta_sec_per_km:
              s.pace_delta_sec_per_km !== null
                ? Number(s.pace_delta_sec_per_km)
                : null,
          })
        );

        const todaySession = sessions.find((s) => s.date === date) ?? null;
        const recentDelta = computeRecentPaceDelta(sessions, date);
        stateVector.recentPaceDeltaSecPerKm = recentDelta;

        if (todaySession) {
          const adapted = adaptPlannedSession({
            session: todaySession,
            readinessScore: stateVector.readinessScore,
            acwr: stateVector.acwr,
            maxAllowedIntensity: stateVector.maxAllowedIntensity,
            recentAvgPaceDeltaSecPerKm: recentDelta,
          });
          stateVector.plannedSession = todaySession;
          stateVector.adaptedSession = adapted;

          if (adapted.wasAdapted && todaySession.status === "PLANNED") {
            await supabase
              .from("training_plan_sessions")
              .update({
                status: "ADAPTED",
                adaptation_note: adapted.adaptationReason,
                updated_at: new Date().toISOString(),
              })
              .eq("id", todaySession.id);
          }
        }
      }
    } catch {
      // Non-fatal if training plan tables aren't populated yet
    }

    const { plan, source, modelUsed } = await synthesizeDailyPlan(stateVector);

    const upsertRes = await supabase.from("daily_plans").upsert(
      {
        date,
        state_vector: stateVector,
        ai_plan: plan,
        model_used: modelUsed,
        approved_on_calendar: false,
      },
      { onConflict: "date" }
    );

    if (upsertRes.error) {
      return NextResponse.json(
        { error: `Errore salvataggio daily_plans: ${upsertRes.error.message}` },
        { status: 500 }
      );
    }

    const payload: DecisionGenerateResponse = {
      date,
      stateVector,
      plan,
      source,
      modelUsed,
      approvedOnCalendar: false,
    };

    return NextResponse.json(payload, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno generazione piano.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
