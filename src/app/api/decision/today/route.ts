import { NextResponse } from "next/server";
import {
  getGrantedGoogleScopes,
  getTodayEvents,
  hasGoogleHealthScope,
} from "@/lib/google-calendar";
import { getGoogleTasks } from "@/lib/google-tasks";
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/time";
import type {
  BiometricsDailyRow,
  CalendarEventsResult,
  DailyPlanRow,
  DashboardDataResponse,
  DecisionSource,
  GoogleTasksResult,
  IcalFeedRow,
  NutritionLogRow,
  TodoRow,
  TrainingPlanRow,
  TrainingPlanSessionRow,
  WorkoutLogRow,
} from "@/types/lifeos";

export const dynamic = "force-dynamic";

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_DECISION_MODEL = "perplexity/decider-v1.3:free";

function normalizeBiometricsRow(row: BiometricsDailyRow): BiometricsDailyRow {
  return {
    ...row,
    sleep_total_min: Number(row.sleep_total_min),
    sleep_deep_min: Number(row.sleep_deep_min),
    sleep_rem_min: Number(row.sleep_rem_min),
    sleep_efficiency: Number(row.sleep_efficiency),
    resting_hr: Number(row.resting_hr),
    hrv_rmssd: row.hrv_rmssd !== null ? Number(row.hrv_rmssd) : null,
    weight_kg: Number(row.weight_kg),
    training_load_au: Number(row.training_load_au),
    distance_km: Number(row.distance_km),
  };
}

function normalizeNutritionRow(row: NutritionLogRow): NutritionLogRow {
  return {
    ...row,
    calories_kcal: Number(row.calories_kcal),
    carbs_g: Number(row.carbs_g),
    protein_g: Number(row.protein_g),
    fat_g: Number(row.fat_g),
    water_ml: Number(row.water_ml),
  };
}

function normalizeWorkoutRow(row: WorkoutLogRow): WorkoutLogRow {
  return {
    ...row,
    duration_min: Number(row.duration_min),
    distance_km: Number(row.distance_km),
    avg_hr: Number(row.avg_hr),
    perceived_exertion: Number(row.perceived_exertion),
    training_load_au: Number(row.training_load_au),
  };
}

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

    const safeGetTasks = async (): Promise<GoogleTasksResult> => {
      try {
        return await getGoogleTasks();
      } catch {
        return { connected: false, enabled: false, tasks: [] };
      }
    };

    const safeGetScopes = async (): Promise<string[]> => {
      try {
        return await getGrantedGoogleScopes();
      } catch {
        return [];
      }
    };

    const [
      planRes,
      biometricsRes,
      nutritionRes,
      workoutsRes,
      todosRes,
      icalFeedsRes,
      trainingPlanRes,
      calendarResult,
      googleTasksResult,
      grantedScopes,
    ] = await Promise.all([
      supabase
        .from("daily_plans")
        .select("*")
        .eq("date", date)
        .maybeSingle(),
      supabase
        .from("biometrics_daily")
        .select("*")
        .lte("date", date)
        .order("date", { ascending: false })
        .limit(90),
      supabase
        .from("nutrition_logs")
        .select("*")
        .lte("date", date)
        .order("date", { ascending: false })
        .limit(30),
      supabase
        .from("workouts_log")
        .select("*")
        .lte("date", date)
        .order("date", { ascending: false })
        .order("performed_at", { ascending: false })
        .limit(100),
      supabase
        .from("todos")
        .select("*")
        .order("completed", { ascending: true })
        .order("due_date", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("ical_feeds")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("training_plans")
        .select("*")
        .eq("active", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      safeGetEvents(),
      safeGetTasks(),
      safeGetScopes(),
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

    if (workoutsRes.error) {
      return NextResponse.json(
        {
          error: `Errore lettura workouts_log: ${workoutsRes.error.message}`,
        },
        { status: 500 }
      );
    }

    if (todosRes.error) {
      return NextResponse.json(
        {
          error: `Errore lettura todos: ${todosRes.error.message}`,
        },
        { status: 500 }
      );
    }

    if (icalFeedsRes.error) {
      return NextResponse.json(
        {
          error: `Errore lettura ical_feeds: ${icalFeedsRes.error.message}`,
        },
        { status: 500 }
      );
    }

    const biometricsDesc = (
      (biometricsRes.data ?? []) as BiometricsDailyRow[]
    ).map(normalizeBiometricsRow);
    const biometricsHistory = [...biometricsDesc].sort((a, b) =>
      a.date.localeCompare(b.date)
    );
    const nutritionHistory = (
      (nutritionRes.data ?? []) as NutritionLogRow[]
    ).map(normalizeNutritionRow);
    const workoutsHistory = ((workoutsRes.data ?? []) as WorkoutLogRow[]).map(
      normalizeWorkoutRow
    );

    const todayBiometrics =
      biometricsDesc.find((row) => row.date === date) ?? null;
    const todayNutrition =
      nutritionHistory.find((row) => row.date === date) ?? null;

    const activeTrainingPlan =
      (trainingPlanRes?.data as TrainingPlanRow | null) ?? null;
    let trainingPlanSessions: TrainingPlanSessionRow[] = [];
    if (activeTrainingPlan) {
      const sessRes = await supabase
        .from("training_plan_sessions")
        .select("*")
        .eq("plan_id", activeTrainingPlan.id)
        .order("date", { ascending: true });

      trainingPlanSessions = (
        (sessRes?.data ?? []) as TrainingPlanSessionRow[]
      ).map((s) => ({
        ...s,
        target_distance_km: Number(s.target_distance_km),
        target_duration_min: Number(s.target_duration_min),
        actual_distance_km:
          s.actual_distance_km !== null ? Number(s.actual_distance_km) : null,
        pace_delta_sec_per_km:
          s.pace_delta_sec_per_km !== null
            ? Number(s.pace_delta_sec_per_km)
            : null,
      }));
    }

    const planRow = (planRes.data ?? null) as DailyPlanRow | null;
    const planSource: DecisionSource =
      planRow?.model_used === "deterministic-fallback"
        ? "deterministic-fallback"
        : "perplexity-decider-v1.3";

    const responsePayload: DashboardDataResponse = {
      date,
      hasBiometrics: todayBiometrics !== null,
      hasNutrition: todayNutrition !== null,
      calendarConnected: calendarResult.connected,
      existingCalendarEvents: calendarResult.events,
      todayBiometrics,
      todayNutrition,
      biometricsHistory,
      nutritionHistory,
      workoutsHistory,
      todos: (todosRes.data ?? []) as TodoRow[],
      icalFeeds: (icalFeedsRes.data ?? []) as IcalFeedRow[],
      googleTasksConnected: googleTasksResult.connected,
      googleTasksErrorHint: googleTasksResult.errorHint ?? null,
      googleTasks: googleTasksResult.tasks,
      googleHealthConnected: hasGoogleHealthScope(grantedScopes),
      activeTrainingPlan,
      trainingPlanSessions,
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
