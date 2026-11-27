import { NextRequest, NextResponse } from "next/server";
import {
  GoogleCalendarAuthError,
  insertLifeOSEvents,
} from "@/lib/google-calendar";
import { CalendarApproveRequestSchema } from "@/lib/schemas/lifeos.schema";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import type { CalendarApproveResponse, DailyPlanRow } from "@/types/lifeos";

export async function POST(request: NextRequest): Promise<NextResponse> {
  let rawBody: unknown = undefined;

  try {
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      rawBody = JSON.parse(rawText);
    }
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = CalendarApproveRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid calendar approval payload.",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not configured on this server." },
      { status: 500 }
    );
  }

  const date = parsed.data?.date ?? getTodayDateString();
  const supabase = getSupabaseAdminClient();

  const { data: planData, error: fetchError } = await supabase
    .from("daily_plans")
    .select("*")
    .eq("date", date)
    .maybeSingle();

  if (fetchError) {
    console.error("Failed to fetch daily plan for approval:", fetchError);
    return NextResponse.json(
      { error: "Failed to load daily plan from database." },
      { status: 500 }
    );
  }

  if (!planData) {
    return NextResponse.json(
      { error: `No daily plan found for ${date}. Generate a plan first.` },
      { status: 404 }
    );
  }

  const planRow = planData as DailyPlanRow;
  const eventsToInsert =
    parsed.data?.events !== undefined
      ? parsed.data.events
      : planRow.ai_plan.proposedCalendarEvents;

  try {
    const { insertedIds } = await insertLifeOSEvents(eventsToInsert);

    const { error: updateError } = await supabase
      .from("daily_plans")
      .update({ approved_on_calendar: true })
      .eq("date", date);

    if (updateError) {
      console.error("Failed to mark daily_plans.approved_on_calendar:", updateError);
      return NextResponse.json(
        {
          error:
            "Events were inserted into Google Calendar, but failed to update plan approval status.",
        },
        { status: 500 }
      );
    }

    const responseBody: CalendarApproveResponse = {
      ok: true,
      insertedCount: insertedIds.length,
      insertedIds,
      approvedOnCalendar: true,
    };

    return NextResponse.json(responseBody, { status: 200 });
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    const message =
      err instanceof Error
        ? err.message
        : "Failed to insert events into Google Calendar.";
    console.error("Calendar approve error:", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
