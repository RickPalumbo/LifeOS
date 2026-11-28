import { NextResponse } from "next/server";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import type {
  TrainingPlanRow,
  TrainingPlanSessionRow,
} from "@/types/lifeos";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Supabase non è configurato sul server." },
        { status: 503 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data: planData, error: planErr } = await supabase
      .from("training_plans")
      .select("*")
      .eq("active", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (planErr) {
      return NextResponse.json(
        { error: `Errore lettura piano attivo: ${planErr.message}` },
        { status: 500 }
      );
    }

    if (!planData) {
      return NextResponse.json(
        { plan: null, sessions: [] },
        { status: 200 }
      );
    }

    const plan = planData as TrainingPlanRow;
    const { data: sessionsData, error: sessErr } = await supabase
      .from("training_plan_sessions")
      .select("*")
      .eq("plan_id", plan.id)
      .order("date", { ascending: true });

    if (sessErr) {
      return NextResponse.json(
        { error: `Errore lettura sedute piano: ${sessErr.message}` },
        { status: 500 }
      );
    }

    const sessions = ((sessionsData ?? []) as TrainingPlanSessionRow[]).map(
      (s) => ({
        ...s,
        target_distance_km: Number(s.target_distance_km),
        target_duration_min: Number(s.target_duration_min),
        actual_distance_km:
          s.actual_distance_km !== null ? Number(s.actual_distance_km) : null,
        pace_delta_sec_per_km:
          s.pace_delta_sec_per_km !== null
            ? Number(s.pace_delta_sec_per_km)
            : null,
      })
    );

    return NextResponse.json({ plan, sessions }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore lettura piano.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(): Promise<NextResponse> {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Supabase non è configurato sul server." },
        { status: 503 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { error } = await supabase
      .from("training_plans")
      .delete()
      .eq("active", true);

    if (error) {
      return NextResponse.json(
        { error: `Errore rimozione piano: ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore eliminazione piano.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
