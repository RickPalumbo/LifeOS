import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseGoogleHealthPayloads } from "@/lib/google-health";

const {
  mockCreateGoogleTask,
  mockToggleGoogleTask,
  mockSyncGoogleHealthData,
  mockIsSupabaseConfigured,
} = vi.hoisted(() => ({
  mockCreateGoogleTask: vi.fn(),
  mockToggleGoogleTask: vi.fn(),
  mockSyncGoogleHealthData: vi.fn(),
  mockIsSupabaseConfigured: vi.fn(() => true),
}));

vi.mock("@/lib/supabase/server", () => ({
  isSupabaseConfigured: mockIsSupabaseConfigured,
}));

vi.mock("@/lib/google-tasks", () => ({
  createGoogleTask: mockCreateGoogleTask,
  toggleGoogleTask: mockToggleGoogleTask,
  deleteGoogleTask: vi.fn(),
}));

vi.mock("@/lib/google-health", async () => {
  const actual = await vi.importActual<typeof import("@/lib/google-health")>(
    "@/lib/google-health"
  );
  return {
    ...actual,
    syncGoogleHealthData: mockSyncGoogleHealthData,
  };
});

import { POST as createGoogleTaskPost } from "@/app/api/google-tasks/route";
import { PATCH as patchGoogleTaskById } from "@/app/api/google-tasks/[id]/route";
import { POST as syncGoogleHealthPost } from "@/app/api/sync/google-health/route";
import { GoogleCalendarAuthError } from "@/lib/google-calendar";
import { GoogleHealthScopeError } from "@/lib/google-health";

describe("Google Health API v4 payload parser", () => {
  it("parses sleep stages, daily resting heart rate, weight, and exercise sessions accurately", () => {
    const result = parseGoogleHealthPayloads({
      sleepPoints: [
        {
          interval: {
            startTime: "2026-11-27T23:00:00Z",
            endTime: "2026-11-28T06:30:00Z",
          },
          sleep: {
            durationMillis: 450 * 60_000,
            stages: [
              {
                stageType: "DEEP",
                interval: {
                  startTime: "2026-11-27T23:30:00Z",
                  endTime: "2026-11-28T01:00:00Z",
                },
              },
              {
                stageType: "REM",
                interval: {
                  startTime: "2026-11-28T04:00:00Z",
                  endTime: "2026-11-28T05:35:00Z",
                },
              },
            ],
          },
        },
      ],
      rhrPoints: [
        {
          sampleTime: "2026-11-28T06:35:00Z",
          dailyRestingHeartRate: { beatsPerMinute: 49 },
        },
      ],
      weightPoints: [
        {
          sampleTime: "2026-11-28T07:00:00Z",
          weight: { grams: 71400 },
        },
      ],
      exercisePoints: [
        {
          interval: {
            startTime: "2026-11-28T08:00:00+01:00",
            endTime: "2026-11-28T08:48:00+01:00",
          },
          exercise: {
            exerciseType: "RUNNING",
            displayName: "Corsa Parco Lambro",
            metricsSummary: {
              activeDurationMillis: 48 * 60_000,
              distanceMillimeters: 8_800_000,
              heartRateSummary: { averageBeatsPerMinute: 150 },
            },
          },
        },
      ],
    });

    expect(result.dayPatches).toHaveLength(1);
    expect(result.dayPatches[0]).toEqual({
      date: "2026-11-28",
      sleep_total_min: 450,
      sleep_deep_min: 90,
      sleep_rem_min: 95,
      resting_hr: 49,
      weight_kg: 71.4,
    });

    expect(result.workouts).toHaveLength(1);
    expect(result.workouts[0]).toMatchObject({
      date: "2026-11-28",
      type: "RUNNING",
      duration_min: 48,
      distance_km: 8.8,
      avg_hr: 150,
      notes: "Corsa Parco Lambro",
      source: "health_connect",
    });
    expect(result.workouts[0]!.training_load_au).toBe(594);
  });

  it("handles partial consent cleanly when only weight data is granted", () => {
    const result = parseGoogleHealthPayloads({
      sleepPoints: [],
      rhrPoints: [],
      weightPoints: [
        {
          sampleTime: "2026-11-28T07:00:00Z",
          weight: { kilograms: 71.2 },
        },
      ],
      exercisePoints: [],
    });

    expect(result.dayPatches).toEqual([
      {
        date: "2026-11-28",
        weight_kg: 71.2,
      },
    ]);
    expect(result.workouts).toHaveLength(0);
  });
});

describe("Google Tasks & Google Health API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
  });

  it("POST /api/google-tasks creates task and PATCH /api/google-tasks/[id] toggles completion", async () => {
    mockCreateGoogleTask.mockResolvedValue({
      id: "gt-1",
      taskListId: "@default",
      taskListTitle: "Google Tasks",
      title: "Comprare gel energetici",
      notes: null,
      dueDate: "2026-11-28",
      completed: false,
    });

    const resPost = await createGoogleTaskPost(
      new Request("http://localhost:3000/api/google-tasks", {
        method: "POST",
        body: JSON.stringify({
          title: "Comprare gel energetici",
          dueDate: "2026-11-28",
        }),
      })
    );
    expect(resPost.status).toBe(201);

    mockToggleGoogleTask.mockResolvedValue(undefined);
    const resPatch = await patchGoogleTaskById(
      new Request("http://localhost:3000/api/google-tasks/gt-1", {
        method: "PATCH",
        body: JSON.stringify({ taskListId: "@default", completed: true }),
      }),
      { params: Promise.resolve({ id: "gt-1" }) }
    );
    expect(resPatch.status).toBe(200);
  });

  it("POST /api/sync/google-health returns 401/403 cleanly and 200 on success", async () => {
    mockSyncGoogleHealthData.mockRejectedValueOnce(
      new GoogleCalendarAuthError("Non connesso")
    );
    expect(
      (
        await syncGoogleHealthPost(
          new Request("http://localhost:3000/api/sync/google-health", {
            method: "POST",
          })
        )
      ).status
    ).toBe(401);

    mockSyncGoogleHealthData.mockRejectedValueOnce(
      new GoogleHealthScopeError("Scope mancante")
    );
    expect(
      (
        await syncGoogleHealthPost(
          new Request("http://localhost:3000/api/sync/google-health", {
            method: "POST",
          })
        )
      ).status
    ).toBe(403);

    mockSyncGoogleHealthData.mockResolvedValueOnce({
      ok: true,
      syncedDays: 14,
      syncedWorkouts: 7,
      daysRequested: 90,
      warnings: [],
    });
    const resOk = await syncGoogleHealthPost(
      new Request("http://localhost:3000/api/sync/google-health", {
        method: "POST",
        body: JSON.stringify({ days: 90 }),
      })
    );
    expect(resOk.status).toBe(200);
    expect(mockSyncGoogleHealthData).toHaveBeenLastCalledWith({ days: 90 });
  });
});
