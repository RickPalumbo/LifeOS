import { NextResponse } from "next/server";
import { normalizeAndValidateIcalUrl } from "@/lib/ical";
import { IcalFeedCreateSchema } from "@/lib/schemas/lifeos.schema";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import type { IcalFeedRow } from "@/types/lifeos";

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
    const { data, error } = await supabase
      .from("ical_feeds")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json(
        { error: `Errore lettura feed iCal: ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { feeds: (data ?? []) as IcalFeedRow[] },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno feed iCal.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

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

    const parsed = IcalFeedCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dati feed iCal non validi.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    let safeUrl: string;
    try {
      safeUrl = normalizeAndValidateIcalUrl(parsed.data.url);
    } catch (urlErr) {
      return NextResponse.json(
        {
          error:
            urlErr instanceof Error
              ? urlErr.message
              : "URL iCalendar non valido.",
        },
        { status: 400 }
      );
    }

    // Verify feed is reachable and looks like iCalendar before storing
    try {
      const probe = await fetch(safeUrl, {
        signal: AbortSignal.timeout(6000),
        cache: "no-store",
      });
      if (!probe.ok) {
        return NextResponse.json(
          { error: `Il feed iCal ha risposto HTTP ${probe.status}.` },
          { status: 400 }
        );
      }
      const preview = await probe.text();
      if (!preview.includes("BEGIN:VCALENDAR")) {
        return NextResponse.json(
          { error: "L'URL non restituisce un file iCalendar (.ics) valido." },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Impossibile raggiungere l'URL iCalendar specificato." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("ical_feeds")
      .upsert(
        {
          name: parsed.data.name,
          url: safeUrl,
          enabled: true,
        },
        { onConflict: "url" }
      )
      .select()
      .single();

    if (error) {
      return NextResponse.json(
        { error: `Errore salvataggio feed iCal: ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { ok: true, feed: data as IcalFeedRow },
      { status: 201 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno salvataggio iCal.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
