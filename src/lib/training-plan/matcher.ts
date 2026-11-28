import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { shiftDateString } from "@/lib/time";
import {
  computeWorkoutPaceSecPerKm,
  formatSecondsToPace,
  parsePaceToSeconds,
} from "@/lib/training-plan/pace";
import type {
  PlanSessionStatus,
  TrainingPlanSessionRow,
  WorkoutLogRow,
} from "@/types/lifeos";

export interface SessionMatchPatch {
  sessionId: string;
  status: PlanSessionStatus;
  matched_workout_id: string;
  actual_distance_km: number;
  actual_pace_min_km: string | null;
  pace_delta_sec_per_km: number | null;
}

/**
 * Pure matcher pairing recorded running workouts (e.g. from Pixel Watch 4)
 * with planned non-REST sessions on exact date first, then ±1 day.
 */
export function computeSessionMatches(
  sessions: TrainingPlanSessionRow[],
  workouts: WorkoutLogRow[]
): SessionMatchPatch[] {
  const runWorkouts = workouts.filter(
    (w) => Boolean(w.id) && w.distance_km > 0.2
  );
  if (runWorkouts.length === 0 || sessions.length === 0) {
    return [];
  }

  const usedWorkoutIds = new Set<string>();
  const matchedSessionIds = new Set<string>();
  const patches: SessionMatchPatch[] = [];

  const applyMatch = (
    session: TrainingPlanSessionRow,
    workout: WorkoutLogRow
  ) => {
    const workoutId = workout.id!;
    usedWorkoutIds.add(workoutId);
    matchedSessionIds.add(session.id);

    const actualPaceSec = computeWorkoutPaceSecPerKm(
      workout.distance_km,
      workout.duration_min
    );
    const targetPaceSec = parsePaceToSeconds(session.target_pace_min_km);
    const paceDeltaSec =
      actualPaceSec !== null && targetPaceSec !== null
        ? actualPaceSec - targetPaceSec
        : null;

    const completionRatio =
      session.target_distance_km > 0
        ? workout.distance_km / session.target_distance_km
        : 1;
    const status: PlanSessionStatus =
      completionRatio >= 0.85 ? "COMPLETED" : "PARTIAL";

    patches.push({
      sessionId: session.id,
      status,
      matched_workout_id: workoutId,
      actual_distance_km: Number(workout.distance_km.toFixed(2)),
      actual_pace_min_km:
        actualPaceSec !== null ? formatSecondsToPace(actualPaceSec) : null,
      pace_delta_sec_per_km: paceDeltaSec,
    });
  };

  // Pass 1: exact date match
  for (const session of sessions) {
    if (session.session_type === "REST") continue;
    const match = runWorkouts.find(
      (w) => w.date === session.date && !usedWorkoutIds.has(w.id!)
    );
    if (match) {
      applyMatch(session, match);
    }
  }

  // Pass 2: ±1 day tolerance for rescheduled sessions
  for (const session of sessions) {
    if (session.session_type === "REST" || matchedSessionIds.has(session.id)) {
      continue;
    }
    const prevDate = shiftDateString(session.date, -1);
    const nextDate = shiftDateString(session.date, 1);
    const match = runWorkouts.find(
      (w) =>
        (w.date === prevDate || w.date === nextDate) &&
        !usedWorkoutIds.has(w.id!)
    );
    if (match) {
      applyMatch(session, match);
    }
  }

  return patches;
}

/**
 * Computes average pace delta (seconds/km, negative = faster than target) across
 * up to 5 most recent matched sessions prior to `upToDate`.
 */
export function computeRecentPaceDelta(
  sessions: TrainingPlanSessionRow[],
  upToDate: string
): number | null {
  const recentMatched = sessions
    .filter(
      (s) =>
        s.date < upToDate &&
        s.pace_delta_sec_per_km !== null &&
        (s.status === "COMPLETED" || s.status === "PARTIAL")
    )
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5);

  if (recentMatched.length === 0) {
    return null;
  }

  const sum = recentMatched.reduce(
    (acc, s) => acc + (s.pace_delta_sec_per_km ?? 0),
    0
  );
  return Math.round(sum / recentMatched.length);
}

/**
 * Loads the active training plan and workouts_log from Supabase, matches
 * completed runs automatically, and persists updated metrics on training_plan_sessions.
 */
export async function syncAndMatchActiveTrainingPlan(): Promise<{
  matchedCount: number;
}> {
  if (!isSupabaseConfigured()) {
    return { matchedCount: 0 };
  }

  const supabase = getSupabaseAdminClient();
  const { data: activePlan, error: planErr } = await supabase
    .from("training_plans")
    .select("id, start_date")
    .eq("active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (planErr || !activePlan) {
    return { matchedCount: 0 };
  }

  const plan = activePlan as { id: string; start_date: string };

  const [sessionsRes, workoutsRes] = await Promise.all([
    supabase
      .from("training_plan_sessions")
      .select("*")
      .eq("plan_id", plan.id)
      .order("date", { ascending: true }),
    supabase
      .from("workouts_log")
      .select("*")
      .gte("date", shiftDateString(plan.start_date, -2))
      .order("date", { ascending: true }),
  ]);

  if (sessionsRes.error || workoutsRes.error) {
    return { matchedCount: 0 };
  }

  const sessions = ((sessionsRes.data ?? []) as TrainingPlanSessionRow[]).map(
    (s) => ({
      ...s,
      target_distance_km: Number(s.target_distance_km),
      target_duration_min: Number(s.target_duration_min),
    })
  );

  const workouts = ((workoutsRes.data ?? []) as WorkoutLogRow[]).map((w) => ({
    ...w,
    distance_km: Number(w.distance_km),
    duration_min: Number(w.duration_min),
    training_load_au: Number(w.training_load_au),
  }));

  const patches = computeSessionMatches(sessions, workouts);
  if (patches.length === 0) {
    return { matchedCount: 0 };
  }

  const nowIso = new Date().toISOString();
  await Promise.all(
    patches.map((patch) =>
      supabase
        .from("training_plan_sessions")
        .update({
          status: patch.status,
          matched_workout_id: patch.matched_workout_id,
          actual_distance_km: patch.actual_distance_km,
          actual_pace_min_km: patch.actual_pace_min_km,
          pace_delta_sec_per_km: patch.pace_delta_sec_per_km,
          updated_at: nowIso,
        })
        .eq("id", patch.sessionId)
    )
  );

  return { matchedCount: patches.length };
}
