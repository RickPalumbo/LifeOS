import { NextResponse } from "next/server";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getTodayDateString, shiftDateString } from "@/lib/time";
import {
  buildTcxWorkoutXml,
  buildWatchStructuredWorkout,
} from "@/lib/training-plan/watch-export";
import type {
  DailyPlanRow,
  TrainingPlanRow,
  TrainingPlanSessionRow,
  WatchStructuredWorkout,
} from "@/types/lifeos";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Supabase non è configurato sul server." },
        { status: 503 }
      );
    }

    const { searchParams } = new URL(request.url);
    const format = searchParams.get("format") === "tcx" ? "tcx" : "json";
    const sessionId = searchParams.get("sessionId");
    const rawDays = Number(searchParams.get("days") ?? "14");
    const days = Number.isFinite(rawDays)
      ? Math.min(60, Math.max(1, Math.round(rawDays)))
      : 14;

    const today = getTodayDateString();
    const horizonDate = shiftDateString(today, days);
    const supabase = getSupabaseAdminClient();

    const [planRes, dailyPlanRes] = await Promise.all([
      supabase
        .from("training_plans")
        .select("*")
        .eq("active", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("daily_plans")
        .select("*")
        .eq("date", today)
        .maybeSingle(),
    ]);

    if (planRes.error) {
      return NextResponse.json(
        { error: `Errore lettura piano attivo: ${planRes.error.message}` },
        { status: 500 }
      );
    }

    const activePlan = (planRes.data ?? null) as TrainingPlanRow | null;
    if (!activePlan) {
      if (format === "tcx") {
        return NextResponse.json(
          { error: "Nessun piano di corsa attivo trovato." },
          { status: 404 }
        );
      }
      return NextResponse.json(
        {
          ok: true,
          planName: null,
          generatedAt: new Date().toISOString(),
          workouts: [],
        },
        { status: 200 }
      );
    }

    let sessQuery = supabase
      .from("training_plan_sessions")
      .select("*")
      .eq("plan_id", activePlan.id)
      .order("date", { ascending: true });

    if (sessionId) {
      sessQuery = sessQuery.eq("id", sessionId);
    } else {
      sessQuery = sessQuery.gte("date", today).lte("date", horizonDate);
    }

    const sessRes = await sessQuery;
    if (sessRes.error) {
      return NextResponse.json(
        { error: `Errore lettura sedute watch: ${sessRes.error.message}` },
        { status: 500 }
      );
    }

    const dailyPlan = (dailyPlanRes?.data ?? null) as DailyPlanRow | null;
    const todayAdapted = dailyPlan?.state_vector?.adaptedSession ?? null;

    const sessions = ((sessRes.data ?? []) as TrainingPlanSessionRow[])
      .map((s) => ({
        ...s,
        target_distance_km: Number(s.target_distance_km),
        target_duration_min: Number(s.target_duration_min),
        actual_distance_km:
          s.actual_distance_km !== null ? Number(s.actual_distance_km) : null,
        pace_delta_sec_per_km:
          s.pace_delta_sec_per_km !== null
            ? Number(s.pace_delta_sec_per_km)
            : null,
      }))
      .filter((s) => s.session_type !== "REST");

    const workouts: WatchStructuredWorkout[] = sessions.map((s) =>
      buildWatchStructuredWorkout(s, s.date === today ? todayAdapted : null)
    );

    if (format === "tcx") {
      const targetWorkout = workouts[0];
      if (!targetWorkout) {
        return NextResponse.json(
          { error: "Nessuna seduta di corsa strutturata disponibile per l'export TCX." },
          { status: 404 }
        );
      }
      const xml = buildTcxWorkoutXml(targetWorkout);
      return new NextResponse(xml, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.garmin.tcx+xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="lifeos-workout-${targetWorkout.date}.tcx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json(
      {
        ok: true,
        planName: activePlan.name,
        generatedAt: new Date().toISOString(),
        workouts,
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Errore esportazione allenamenti Pixel Watch.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
