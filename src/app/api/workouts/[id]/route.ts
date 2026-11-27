import { NextResponse } from "next/server";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Supabase non è configurato sul server." },
        { status: 503 }
      );
    }

    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json(
        { error: "ID allenamento non valido." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();

    const { data: existing, error: fetchError } = await supabase
      .from("workouts_log")
      .select("id, date")
      .eq("id", id)
      .maybeSingle();

    if (fetchError) {
      return NextResponse.json(
        { error: `Errore ricerca allenamento: ${fetchError.message}` },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { error: "Allenamento non trovato." },
        { status: 404 }
      );
    }

    const workoutDate = (existing as { id: string; date: string }).date;

    const { error: deleteError } = await supabase
      .from("workouts_log")
      .delete()
      .eq("id", id);

    if (deleteError) {
      return NextResponse.json(
        { error: `Errore eliminazione allenamento: ${deleteError.message}` },
        { status: 500 }
      );
    }

    const { data: remainingWorkouts, error: listError } = await supabase
      .from("workouts_log")
      .select("distance_km, training_load_au")
      .eq("date", workoutDate);

    if (!listError && remainingWorkouts) {
      const totals = (
        remainingWorkouts as Array<{
          distance_km: number;
          training_load_au: number;
        }>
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
        .eq("date", workoutDate);
    }

    return NextResponse.json(
      { ok: true, deletedId: id },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno eliminazione.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
