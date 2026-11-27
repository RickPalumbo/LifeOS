import { NextResponse } from "next/server";
import { ManualNutritionLogInputSchema } from "@/lib/schemas/lifeos.schema";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import type { NutritionLogRow } from "@/types/lifeos";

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

    const parsed = ManualNutritionLogInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Dati nutrizione non validi.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const date = input.date ?? getTodayDateString();
    const supabase = getSupabaseAdminClient();

    const { data: existingData, error: fetchError } = await supabase
      .from("nutrition_logs")
      .select("*")
      .eq("date", date)
      .maybeSingle();

    if (fetchError) {
      return NextResponse.json(
        { error: `Errore lettura nutrizione: ${fetchError.message}` },
        { status: 500 }
      );
    }

    const existing = existingData as NutritionLogRow | null;
    const nowIso = new Date().toISOString();
    const lastMealAt = input.updateLastMeal
      ? nowIso
      : (existing?.last_meal_at ?? null);

    const record: Omit<NutritionLogRow, "id"> =
      input.mode === "add"
        ? {
            date,
            calories_kcal:
              Number(existing?.calories_kcal ?? 0) + input.caloriesKcal,
            carbs_g: Number(
              (Number(existing?.carbs_g ?? 0) + input.carbsG).toFixed(1)
            ),
            protein_g: Number(
              (Number(existing?.protein_g ?? 0) + input.proteinG).toFixed(1)
            ),
            fat_g: Number(
              (Number(existing?.fat_g ?? 0) + input.fatG).toFixed(1)
            ),
            water_ml: Number(existing?.water_ml ?? 0) + input.waterMl,
            last_meal_at: lastMealAt,
            updated_at: nowIso,
          }
        : {
            date,
            calories_kcal: input.caloriesKcal,
            carbs_g: Number(input.carbsG.toFixed(1)),
            protein_g: Number(input.proteinG.toFixed(1)),
            fat_g: Number(input.fatG.toFixed(1)),
            water_ml: input.waterMl,
            last_meal_at: lastMealAt,
            updated_at: nowIso,
          };

    const { data: upserted, error: upsertError } = await supabase
      .from("nutrition_logs")
      .upsert(record, { onConflict: "date" })
      .select()
      .single();

    if (upsertError) {
      return NextResponse.json(
        { error: `Errore salvataggio nutrizione: ${upsertError.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { ok: true, nutrition: upserted as NutritionLogRow },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno nutrizione.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
