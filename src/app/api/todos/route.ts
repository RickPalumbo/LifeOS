import { NextResponse } from "next/server";
import { TodoCreateSchema } from "@/lib/schemas/lifeos.schema";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import type { TodoRow } from "@/types/lifeos";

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
      .from("todos")
      .select("*")
      .order("completed", { ascending: true })
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json(
        { error: `Errore lettura to-do: ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { todos: (data ?? []) as TodoRow[] },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno lettura to-do.";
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

    const parsed = TodoCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dati to-do non validi.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("todos")
      .insert({
        title: parsed.data.title,
        category: parsed.data.category,
        priority: parsed.data.priority,
        due_date: parsed.data.dueDate ?? null,
        completed: false,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json(
        { error: `Errore salvataggio to-do: ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, todo: data as TodoRow }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Errore interno creazione to-do.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
