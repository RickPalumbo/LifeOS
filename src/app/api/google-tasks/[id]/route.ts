import { NextResponse } from "next/server";
import { GoogleCalendarAuthError } from "@/lib/google-calendar";
import { deleteGoogleTask, toggleGoogleTask } from "@/lib/google-tasks";
import { GoogleTaskUpdateSchema } from "@/lib/schemas/lifeos.schema";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    if (!id.trim()) {
      return NextResponse.json({ error: "ID task mancante." }, { status: 400 });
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

    const parsed = GoogleTaskUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Parametri aggiornamento Google Task non validi.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    await toggleGoogleTask(parsed.data.taskListId, id, parsed.data.completed);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    const message =
      err instanceof Error
        ? err.message
        : "Errore aggiornamento Google Task.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const taskListId = searchParams.get("taskListId") || "@default";

    if (!id.trim()) {
      return NextResponse.json({ error: "ID task mancante." }, { status: 400 });
    }

    await deleteGoogleTask(taskListId, id);
    return NextResponse.json({ ok: true, deletedId: id }, { status: 200 });
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    const message =
      err instanceof Error ? err.message : "Errore eliminazione Google Task.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
