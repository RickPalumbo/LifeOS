import { NextResponse } from "next/server";
import {
  buildDecisionStateVector,
  computeDigestiveLockUntil,
} from "@/lib/decision-engine/scoring";
import { findCandidateSlotsForDate } from "@/lib/decision-engine/slotFinder";
import { synthesizeDailyPlan } from "@/lib/decision-engine/synthesizer";
import { DecisionGenerateRequestSchema } from "@/lib/schemas/lifeos.schema";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import type {
  BiometricsDailyRow,
  DecisionGenerateResponse,
  NutritionLogRow,
} from "@/types/lifeos";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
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

    const biometricsRows = (biometricsRes.data ?? []) as BiometricsDailyRow[];
    const nutritionRow = (nutritionRes.data ?? null) as NutritionLogRow | null;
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
