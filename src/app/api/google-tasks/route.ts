import { NextResponse } from "next/server";
import { GoogleCalendarAuthError } from "@/lib/google-calendar";
import { createGoogleTask } from "@/lib/google-tasks";
import { GoogleTaskCreateSchema } from "@/lib/schemas/lifeos.schema";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Body JSON non valido." },
        { status: 400 }
      );
    }

    const parsed = GoogleTaskCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Dati Google Task non validi.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const task = await createGoogleTask(parsed.data);
    return NextResponse.json({ ok: true, task }, { status: 201 });
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    const message =
      err instanceof Error ? err.message : "Errore creazione Google Task.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
