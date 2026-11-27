import { NextResponse } from "next/server";
import { getTodayEvents } from "@/lib/google-calendar";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import type {
  CalendarEventsResult,
  DailyPlanRow,
  DashboardDataResponse,
  DecisionSource,
} from "@/types/lifeos";

export const dynamic = "force-dynamic";

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_DECISION_MODEL = "perplexity/decider-v1.3:free";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const { searchParams } = new URL(request.url);
    const requestedDate = searchParams.get("date");

    if (requestedDate !== null && !DATE_REGEX.test(requestedDate)) {
      return NextResponse.json(
        { error: "Parametro date non valido (atteso YYYY-MM-DD)." },
        { status: 400 }
      );
    }

    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        {
          error:
            "Supabase non è configurato sul server (.env.local mancante).",
        },
        { status: 503 }
      );
    }

    const date = requestedDate ?? getTodayDateString();
    const supabase = getSupabaseAdminClient();

    const safeGetEvents = async (): Promise<CalendarEventsResult> => {
      try {
        return await getTodayEvents(date);
      } catch {
        return { connected: false, events: [] };
      }
    };

    const [planRes, biometricsRes, nutritionRes, calendarResult] =
      await Promise.all([
        supabase
          .from("daily_plans")
          .select("*")
          .eq("date", date)
          .maybeSingle(),
        supabase
          .from("biometrics_daily")
          .select("id")
          .eq("date", date)
          .maybeSingle(),
        supabase
          .from("nutrition_logs")
          .select("id")
          .eq("date", date)
          .maybeSingle(),
        safeGetEvents(),
      ]);

    if (planRes.error) {
      return NextResponse.json(
        { error: `Errore lettura daily_plans: ${planRes.error.message}` },
        { status: 500 }
      );
    }

    if (biometricsRes.error) {
      return NextResponse.json(
        {
          error: `Errore lettura biometrics_daily: ${biometricsRes.error.message}`,
        },
        { status: 500 }
      );
    }

    if (nutritionRes.error) {
      return NextResponse.json(
        {
          error: `Errore lettura nutrition_logs: ${nutritionRes.error.message}`,
        },
        { status: 500 }
      );
    }

    const planRow = (planRes.data ?? null) as DailyPlanRow | null;
    const planSource: DecisionSource =
      planRow?.model_used === "deterministic-fallback"
        ? "deterministic-fallback"
        : "perplexity-decider-v1.3";

    const responsePayload: DashboardDataResponse = {
      date,
      hasBiometrics: Boolean(biometricsRes.data),
      hasNutrition: Boolean(nutritionRes.data),
      calendarConnected: calendarResult.connected,
      existingCalendarEvents: calendarResult.events,
      planRecord: planRow
        ? {
            stateVector: planRow.state_vector,
            plan: planRow.ai_plan,
            modelUsed: planRow.model_used,
            source: planSource,
            approvedOnCalendar: Boolean(planRow.approved_on_calendar),
            createdAt: planRow.created_at ?? null,
          }
        : null,
      activeModel: process.env.DECISION_MODEL || DEFAULT_DECISION_MODEL,
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Errore interno caricamento dashboard.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
