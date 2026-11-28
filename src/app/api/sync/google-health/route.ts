import { NextResponse } from "next/server";
import { z } from "zod";
import { GoogleCalendarAuthError } from "@/lib/google-calendar";
import {
  GoogleHealthScopeError,
  syncGoogleHealthData,
} from "@/lib/google-health";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const SyncGoogleHealthBodySchema = z
  .object({
    days: z.number().int().min(7).max(365).optional(),
  })
  .optional();

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Supabase non è configurato sul server." },
        { status: 503 }
      );
    }

    let days = 90;
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        return NextResponse.json(
          { error: "Body JSON non valido." },
          { status: 400 }
        );
      }
      const parsed = SyncGoogleHealthBodySchema.safeParse(parsedJson);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Parametro days non valido (atteso 7–365)." },
          { status: 400 }
        );
      }
      days = parsed.data?.days ?? 90;
    }

    const result = await syncGoogleHealthData({ days });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof GoogleHealthScopeError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    const message =
      err instanceof Error
        ? err.message
        : "Errore sincronizzazione Google Health.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
