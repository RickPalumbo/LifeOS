import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildTcxWorkoutXml,
  buildWatchStructuredWorkout,
  paceSecToSpeedMps,
} from "@/lib/training-plan/watch-export";
import type { AdaptedSessionSummary, TrainingPlanSessionRow } from "@/types/lifeos";

const { mockGetSupabaseAdminClient, mockIsSupabaseConfigured } = vi.hoisted(
  () => ({
    mockGetSupabaseAdminClient: vi.fn(),
    mockIsSupabaseConfigured: vi.fn(() => true),
  })
);

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: mockGetSupabaseAdminClient,
  isSupabaseConfigured: mockIsSupabaseConfigured,
}));

import { GET as getWatchWorkouts } from "@/app/api/watch/planned-workouts/route";

describe("Pixel Watch 4 structured workout export & Health Connect builder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
  });

  const intervalSession: TrainingPlanSessionRow = {
    id: "sess-int-1",
    plan_id: "plan-1",
    date: "2026-11-28",
    week_number: 1,
    session_type: "INTERVALS",
    title: "Ripetute 6x1000m",
    target_distance_km: 9,
    target_duration_min: 48,
    target_pace_min_km: "5:05/km",
    blocks: [
      { label: "Riscaldamento", phase: "WARMUP", distanceKm: 2, targetPaceMinKm: "6:00/km" },
      { label: "1000m soglia", phase: "INTERVAL", repeat: 6, distanceKm: 1, targetPaceMinKm: "5:05/km" },
      { label: "Recupero jog", phase: "RECOVERY", durationMin: 2, targetPaceMinKm: "6:15/km" },
      { label: "Defaticamento", phase: "COOLDOWN", distanceKm: 1, targetPaceMinKm: "6:10/km" },
    ],
    status: "PLANNED",
    matched_workout_id: null,
    actual_distance_km: null,
    actual_pace_min_km: null,
    pace_delta_sec_per_km: null,
    adaptation_note: null,
  };

  it("pairs repeated INTERVAL + RECOVERY blocks with Z4 HR and speed bounds", () => {
    const workout = buildWatchStructuredWorkout(intervalSession);

    expect(workout.watchModeLabel).toContain("Intervalli");
    expect(workout.primaryHrZone.zone).toBe(4);
    expect(workout.watchSettings.autoLapKm).toBe(0.4);
    expect(workout.blocks).toHaveLength(3); // Warmup, 6x(Interval+Recovery), Cooldown

    const repBlock = workout.blocks[1]!;
    expect(repBlock.repetitions).toBe(6);
    expect(repBlock.steps).toHaveLength(2);
    expect(repBlock.steps[0]!.completionGoal).toEqual({
      type: "DISTANCE_METERS",
      value: 1000,
    });
    expect(repBlock.steps[0]!.speedTargetMps?.min).toBeLessThan(
      repBlock.steps[0]!.speedTargetMps?.max ?? 0
    );
    expect(paceSecToSpeedMps(300)).toBe(3.33);
    expect(workout.healthConnectRecord.recordType).toBe(
      "PlannedExerciseSessionRecord"
    );
  });

  it("applies EASY_RUN Z2 defaults and honors adaptedOverride", () => {
    const easySession: TrainingPlanSessionRow = {
      ...intervalSession,
      id: "sess-easy-1",
      session_type: "EASY_RUN",
      title: "Corsa Facile 8 km",
      target_distance_km: 8,
      target_pace_min_km: "5:50/km",
      blocks: [],
    };
    const easyWatch = buildWatchStructuredWorkout(easySession);
    expect(easyWatch.primaryHrZone.zone).toBe(2);
    expect(easyWatch.watchSettings.autoLapKm).toBe(1);
    expect(easyWatch.blocks).toHaveLength(1);

    const adaptedOverride: AdaptedSessionSummary = {
      originalTitle: intervalSession.title,
      adaptedTitle: "Ripetute -> Corsa Facile 6 km",
      sessionType: "EASY_RUN",
      targetDistanceKm: 6,
      targetDurationMin: 36,
      targetPaceMinKm: "6:00/km",
      blocks: [{ label: "Facile adattata", phase: "MAIN", distanceKm: 6, targetPaceMinKm: "6:00/km" }],
      wasAdapted: true,
      adaptationReason: "Readiness bassa.",
      recentAvgPaceDeltaSecPerKm: 12,
    };

    const adaptedWatch = buildWatchStructuredWorkout(intervalSession, adaptedOverride);
    expect(adaptedWatch.isAdapted).toBe(true);
    expect(adaptedWatch.title).toBe("Ripetute -> Corsa Facile 6 km");
    expect(adaptedWatch.primaryHrZone.zone).toBe(2);
  });

  it("generates valid TCX XML with Repeat_t and Step_t elements", () => {
    const workout = buildWatchStructuredWorkout(intervalSession);
    const xml = buildTcxWorkoutXml(workout);

    expect(xml).toContain('TrainingCenterDatabase');
    expect(xml).toContain('<Workout Sport="Running">');
    expect(xml).toContain('<Repetitions>6</Repetitions>');
    expect(xml).toContain('<Meters>1000</Meters>');
  });

  it("GET /api/watch/planned-workouts serves JSON and TCX responses", async () => {
    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "training_plans") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { id: "plan-1", name: "Mezza Prep", active: true },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "daily_plans") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          };
        }
        if (table === "training_plan_sessions") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  gte: () => ({
                    lte: vi.fn().mockResolvedValue({
                      data: [intervalSession],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const jsonRes = await getWatchWorkouts(
      new Request("http://localhost:3000/api/watch/planned-workouts?days=14")
    );
    expect(jsonRes.status).toBe(200);
    const body = (await jsonRes.json()) as {
      ok: boolean;
      planName: string;
      workouts: Array<{ title: string }>;
    };
    expect(body.ok).toBe(true);
    expect(body.planName).toBe("Mezza Prep");
    expect(body.workouts).toHaveLength(1);

    const tcxRes = await getWatchWorkouts(
      new Request("http://localhost:3000/api/watch/planned-workouts?format=tcx")
    );
    expect(tcxRes.status).toBe(200);
    expect(tcxRes.headers.get("content-type")).toContain("tcx+xml");
    const tcxText = await tcxRes.text();
    expect(tcxText).toContain("<Workout Sport=\"Running\">");
  });
});
