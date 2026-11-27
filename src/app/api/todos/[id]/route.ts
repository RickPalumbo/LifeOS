import { NextResponse } from "next/server";
import { TodoUpdateSchema } from "@/lib/schemas/lifeos.schema";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import type { TodoRow } from "@/types/lifeos";

export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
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
        { error: "ID to-do non valido." },
        { status: 400 }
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

    const parsed = TodoUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Aggiornamento to-do non valido.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {};
    if (parsed.data.completed !== undefined) {
      updates.completed = parsed.data.completed;
      updates.completed_at = parsed.data.completed
        ? new Date().toISOString()
        : null;
    }
    if (parsed.data.title !== undefined) {
      updates.title = parsed.data.title;
    }
    if (parsed.data.category !== undefined) {
      updates.category = parsed.data.category;
    }
    if (parsed.data.priority !== undefined) {
      updates.priority = parsed.data.priority;
    }
    if (parsed.data.dueDate !== undefined) {
      updates.due_date = parsed.data.dueDate;
    }

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("todos")
      .update(updates)
      .eq("id", id)
      .select()
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: `Errore aggiornamento to-do: ${error.message}` },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: "Attività non trovata." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, todo: data as TodoRow }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno aggiornamento to-do.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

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
        { error: "ID to-do non valido." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("todos")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: `Errore eliminazione to-do: ${error.message}` },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: "Attività non trovata." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, deletedId: id }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno eliminazione to-do.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
