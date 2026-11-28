import { NextResponse } from "next/server";
import { TrainingPlanImportRequestSchema } from "@/lib/schemas/lifeos.schema";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import { syncAndMatchActiveTrainingPlan } from "@/lib/training-plan/matcher";
import { parseGeminiTrainingPlan } from "@/lib/training-plan/parser";
import type {
  TrainingPlanRow,
  TrainingPlanSessionRow,
} from "@/types/lifeos";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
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
      return NextResponse.json(
        { error: "Body JSON non valido." },
        { status: 400 }
      );
    }

    const parsed = TrainingPlanImportRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Testo del piano non valido (minimo 10 caratteri).",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const startDate = parsed.data.startDate ?? getTodayDateString();
    const structuredPlan = await parseGeminiTrainingPlan(
      parsed.data.rawText,
      startDate,
      parsed.data.name
    );

    const supabase = getSupabaseAdminClient();

    // Deactivate previously active plans so one plan stays primary
    await supabase
      .from("training_plans")
      .update({ active: false })
      .eq("active", true);

    const { data: createdPlan, error: planErr } = await supabase
      .from("training_plans")
      .insert({
        name: structuredPlan.name,
        goal: parsed.data.goal?.trim() || structuredPlan.goal,
        raw_source: parsed.data.rawText,
        start_date: startDate,
        active: true,
      })
      .select()
      .single();

    if (planErr || !createdPlan) {
      return NextResponse.json(
        {
          error: `Errore salvataggio piano: ${planErr?.message ?? "unknown"}`,
        },
        { status: 500 }
      );
    }

    const planRow = createdPlan as TrainingPlanRow;

    const sessionInserts = structuredPlan.sessions.map((s) => ({
      plan_id: planRow.id,
      date: s.date,
      week_number: s.weekNumber,
      session_type: s.sessionType,
      title: s.title,
      target_distance_km: s.targetDistanceKm,
      target_duration_min: s.targetDurationMin,
      target_pace_min_km: s.targetPaceMinKm,
      blocks: s.blocks,
      status: "PLANNED",
    }));

    const { error: sessionsErr } = await supabase
      .from("training_plan_sessions")
      .insert(sessionInserts);

    if (sessionsErr) {
      return NextResponse.json(
        { error: `Errore salvataggio sedute: ${sessionsErr.message}` },
        { status: 500 }
      );
    }

    // Automatically pair already-synced Pixel Watch 4 workouts against imported sessions
    const { matchedCount } = await syncAndMatchActiveTrainingPlan();

    const { data: finalSessions } = await supabase
      .from("training_plan_sessions")
      .select("*")
      .eq("plan_id", planRow.id)
      .order("date", { ascending: true });

    const normalizedSessions = (
      (finalSessions ?? []) as TrainingPlanSessionRow[]
    ).map((s) => ({
      ...s,
      target_distance_km: Number(s.target_distance_km),
      target_duration_min: Number(s.target_duration_min),
      actual_distance_km:
        s.actual_distance_km !== null ? Number(s.actual_distance_km) : null,
      pace_delta_sec_per_km:
        s.pace_delta_sec_per_km !== null
          ? Number(s.pace_delta_sec_per_km)
          : null,
    }));

    return NextResponse.json(
      {
        ok: true,
        plan: planRow,
        sessions: normalizedSessions,
        matchedCount,
      },
      { status: 201 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore importazione piano Gemini.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
