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
        { error: "ID feed iCal non valido." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("ical_feeds")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: `Errore rimozione feed iCal: ${error.message}` },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: "Feed iCal non trovato." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, deletedId: id }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno rimozione iCal.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
