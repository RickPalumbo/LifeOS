import { NextResponse } from "next/server";
import { computeSingleWorkoutLoad } from "@/lib/health/load";
import { ManualWorkoutInputSchema } from "@/lib/schemas/lifeos.schema";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getTodayDateString, toRomeIso } from "@/lib/time";
import { syncAndMatchActiveTrainingPlan } from "@/lib/training-plan/matcher";
import type { WorkoutLogRow } from "@/types/lifeos";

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

    const parsed = ManualWorkoutInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Dati allenamento non validi.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const date = input.date ?? getTodayDateString();
    const performedAt = input.performedAt ?? toRomeIso(new Date());
    const trainingLoadAu = computeSingleWorkoutLoad({
      durationMin: input.durationMin,
      distanceKm: input.distanceKm,
      avgHr: input.avgHr,
      perceivedExertion: input.perceivedExertion,
    });

    const record: Omit<WorkoutLogRow, "id"> = {
      date,
      type: input.type,
      duration_min: input.durationMin,
      distance_km: Number(input.distanceKm.toFixed(2)),
      avg_hr: input.avgHr,
      perceived_exertion: input.perceivedExertion,
      training_load_au: trainingLoadAu,
      performed_at: performedAt,
      notes: input.notes?.trim() ? input.notes.trim() : null,
      source: "manual",
    };

    const supabase = getSupabaseAdminClient();

    const { data: inserted, error: insertError } = await supabase
      .from("workouts_log")
      .insert(record)
      .select()
      .single();

    if (insertError) {
      return NextResponse.json(
        { error: `Errore salvataggio allenamento: ${insertError.message}` },
        { status: 500 }
      );
    }

    // Recompute daily total load & distance on biometrics_daily if a row exists for that date
    const { data: dayWorkouts, error: listError } = await supabase
      .from("workouts_log")
      .select("distance_km, training_load_au")
      .eq("date", date);

    if (!listError && dayWorkouts) {
      const totals = (
        dayWorkouts as Array<{ distance_km: number; training_load_au: number }>
      ).reduce(
        (acc, w) => ({
          distance: acc.distance + Number(w.distance_km),
          load: acc.load + Number(w.training_load_au),
        }),
        { distance: 0, load: 0 }
      );

      await supabase
        .from("biometrics_daily")
        .update({
          distance_km: Number(totals.distance.toFixed(2)),
          training_load_au: Number(totals.load.toFixed(2)),
          updated_at: new Date().toISOString(),
        })
        .eq("date", date);
    }

    try {
      await syncAndMatchActiveTrainingPlan();
    } catch {
      // Non-fatal
    }

    return NextResponse.json(
      { ok: true, workout: inserted as WorkoutLogRow },
      { status: 201 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno salvataggio.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
