import { NextResponse } from "next/server";
import { z } from "zod";
import {
  mergeNormalizedImports,
  parseUniversalHealthPayload,
  persistNormalizedHealthImport,
} from "@/lib/health/hc-webhook";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ImportFilesSchema = z.object({
  files: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        content: z.unknown(),
      })
    )
    .min(1)
    .max(20),
});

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

    const parsed = ImportFilesSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Seleziona almeno un file JSON valido (massimo 20 file)." },
        { status: 400 }
      );
    }

    const parsedItems = parsed.data.files.map((file) =>
      parseUniversalHealthPayload(file.content)
    );
    const merged = mergeNormalizedImports(parsedItems);

    if (
      merged.dayBiometrics.length === 0 &&
      merged.dayNutrition.length === 0 &&
      merged.workouts.length === 0
    ) {
      return NextResponse.json(
        {
          error:
            "Nessun dato biometrico, sonno, frequenza cardiaca o corsa trovato nei file JSON caricati.",
        },
        { status: 400 }
      );
    }

    const result = await persistNormalizedHealthImport(merged);
    return NextResponse.json(
      {
        ok: true,
        filesProcessed: parsed.data.files.length,
        ...result,
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore importazione file JSON.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
