import { NextResponse } from "next/server";
import { ManualBiometricsInputSchema } from "@/lib/schemas/lifeos.schema";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import type { BiometricsDailyRow } from "@/types/lifeos";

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

    const parsed = ManualBiometricsInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Dati biometrici non validi.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const date = input.date ?? getTodayDateString();
    const supabase = getSupabaseAdminClient();

    const [existingBioRes, dayWorkoutsRes] = await Promise.all([
      supabase
        .from("biometrics_daily")
        .select("training_load_au, distance_km")
        .eq("date", date)
        .maybeSingle(),
      supabase
        .from("workouts_log")
        .select("distance_km, training_load_au")
        .eq("date", date),
    ]);

    if (existingBioRes.error) {
      return NextResponse.json(
        {
          error: `Errore lettura biometria: ${existingBioRes.error.message}`,
        },
        { status: 500 }
      );
    }

    let trainingLoadAu = Number(
      (existingBioRes.data as { training_load_au?: number } | null)
        ?.training_load_au ?? 0
    );
    let distanceKm = Number(
      (existingBioRes.data as { distance_km?: number } | null)?.distance_km ?? 0
    );

    if (!dayWorkoutsRes.error && dayWorkoutsRes.data && dayWorkoutsRes.data.length > 0) {
      const totals = (
        dayWorkoutsRes.data as Array<{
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
      distanceKm = Number(totals.distance.toFixed(2));
      trainingLoadAu = Number(totals.load.toFixed(2));
    }

    const record: Omit<BiometricsDailyRow, "id"> = {
      date,
      sleep_total_min: input.sleepTotalMin,
      sleep_deep_min: input.sleepDeepMin,
      sleep_rem_min: input.sleepRemMin,
      sleep_efficiency: Number(input.sleepEfficiency.toFixed(1)),
      resting_hr: input.restingHr,
      hrv_rmssd:
        input.hrvRmssd !== null ? Number(input.hrvRmssd.toFixed(1)) : null,
      weight_kg: Number(input.weightKg.toFixed(2)),
      training_load_au: trainingLoadAu,
      distance_km: distanceKm,
      updated_at: new Date().toISOString(),
    };

    const { data: upserted, error: upsertError } = await supabase
      .from("biometrics_daily")
      .upsert(record, { onConflict: "date" })
      .select()
      .single();

    if (upsertError) {
      return NextResponse.json(
        { error: `Errore salvataggio biometria: ${upsertError.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { ok: true, biometrics: upserted as BiometricsDailyRow },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno biometria.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
