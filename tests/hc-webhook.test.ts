import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseUniversalHealthPayload } from "@/lib/health/hc-webhook";
import { getLastWebhookAttempt } from "@/lib/health/webhook-diagnostics";

const {
  mockGetSupabaseAdminClient,
  mockIsSupabaseConfigured,
  mockSyncAndMatchActiveTrainingPlan,
} = vi.hoisted(() => ({
  mockGetSupabaseAdminClient: vi.fn(),
  mockIsSupabaseConfigured: vi.fn(() => true),
  mockSyncAndMatchActiveTrainingPlan: vi.fn().mockResolvedValue({ matchedCount: 1 }),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: mockGetSupabaseAdminClient,
  isSupabaseConfigured: mockIsSupabaseConfigured,
}));

vi.mock("@/lib/training-plan/matcher", () => ({
  syncAndMatchActiveTrainingPlan: mockSyncAndMatchActiveTrainingPlan,
}));

import { POST as hcWebhookPost } from "@/app/api/sync/hc-webhook/route";
import { POST as importFilesPost } from "@/app/api/sync/import-files/route";

describe("HC Webhook & Fitbit/Takeout JSON universal sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.HEALTH_SYNC_API_KEY = "test-hc-key";
    mockIsSupabaseConfigured.mockReturnValue(true);
  });

  it("parses HC Webhook payload with sleep stages, RHR, HRV, weight, exercise, and hydration", () => {
    const payload = {
      timestamp: "2026-11-29T08:00:00Z",
      platform: "android",
      data: {
        sleep: [
          {
            start_time: "2026-11-28T23:00:00Z",
            end_time: "2026-11-29T06:30:00Z",
            stages: [
              { stage: "DEEP", start_time: "2026-11-29T00:00:00Z", end_time: "2026-11-29T01:30:00Z" },
              { stage: "REM", start_time: "2026-11-29T03:00:00Z", end_time: "2026-11-29T04:40:00Z" },
            ],
          },
        ],
        resting_heart_rate: [{ time: "2026-11-29T06:00:00Z", beats_per_minute: 49 }],
        heart_rate_variability_rmssd: [
          { time: "2026-11-29T06:05:00Z", heart_rate_variability_millis: 62.4 },
        ],
        weight: [{ time: "2026-11-29T07:00:00Z", in_kilograms: 70.8 }],
        hydration: [{ start_time: "2026-11-29T07:30:00Z", in_milliliters: 500 }],
        exercise: [
          {
            exercise_type: "RUNNING",
            start_time: "2026-11-29T07:45:00Z",
            end_time: "2026-11-29T08:30:00Z",
            distance_meters: 8500,
            average_heart_rate: 152,
          },
        ],
      },
    };

    const parsed = parseUniversalHealthPayload(payload);
    expect(parsed.dayBiometrics).toHaveLength(1);
    expect(parsed.dayBiometrics[0]).toMatchObject({
      date: "2026-11-29",
      sleep_total_min: 450,
      sleep_deep_min: 90,
      sleep_rem_min: 100,
      resting_hr: 49,
      hrv_rmssd: 62.4,
      weight_kg: 70.8,
    });
    expect(parsed.dayNutrition[0]).toMatchObject({
      date: "2026-11-29",
      water_ml: 500,
    });
    expect(parsed.workouts).toHaveLength(1);
    expect(parsed.workouts[0]).toMatchObject({
      date: "2026-11-29",
      type: "RUNNING",
      distance_km: 8.5,
      duration_min: 45,
      avg_hr: 152,
    });
  });

  it("parses Google Takeout / Fitbit sleep & exercise arrays", () => {
    const sleepJson = [
      {
        dateOfSleep: "2026-11-28",
        minutesAsleep: 425,
        efficiency: 92,
        levels: { summary: { deep: { minutes: 88 }, rem: { minutes: 94 } } },
      },
    ];
    const exerciseJson = [
      {
        activityName: "Run",
        startTime: "2026-11-28T07:00:00Z",
        activeDuration: 3600000,
        distance: 10.2,
        distanceUnit: "Kilometer",
        averageHeartRate: 156,
      },
    ];

    const sleepParsed = parseUniversalHealthPayload(sleepJson);
    expect(sleepParsed.dayBiometrics[0]).toMatchObject({
      date: "2026-11-28",
      sleep_total_min: 425,
      sleep_deep_min: 88,
      sleep_rem_min: 94,
      sleep_efficiency: 92,
    });

    const exParsed = parseUniversalHealthPayload(exerciseJson);
    expect(exParsed.workouts[0]).toMatchObject({
      date: "2026-11-28",
      type: "RUNNING",
      duration_min: 60,
      distance_km: 10.2,
      avg_hr: 156,
    });
  });

  it("authenticates POST /api/sync/hc-webhook via X-Webhook-Token or Bearer and persists records", async () => {
    const unauthorizedRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        body: JSON.stringify({ data: {} }),
      })
    );
    expect(unauthorizedRes.status).toBe(401);

    const upsertBio = vi.fn().mockResolvedValue({ error: null });
    const insertWorkouts = vi.fn().mockResolvedValue({ error: null });

    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "workouts_log") {
          return {
            delete: () => ({
              in: vi.fn().mockResolvedValue({ error: null }),
              eq: () => ({ in: vi.fn().mockResolvedValue({ error: null }) }),
            }),
            insert: insertWorkouts,
            select: () => ({
              eq: () => ({ in: vi.fn().mockResolvedValue({ data: [], error: null }) }),
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          };
        }
        if (table === "biometrics_daily") {
          return {
            select: () => ({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
              gt: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
                  }),
                }),
              }),
            }),
            upsert: upsertBio,
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const okRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-Webhook-Token": "test-hc-key" },
        body: JSON.stringify({
          data: {
            resting_heart_rate: [{ time: "2026-11-29T07:00:00Z", beats_per_minute: 50 }],
          },
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { ok: boolean; syncedDays: number };
    expect(body.ok).toBe(true);
    expect(body.syncedDays).toBe(1);
    expect(upsertBio).toHaveBeenCalledTimes(1);
  });

  it("POST /api/sync/import-files merges and saves multiple JSON exports", async () => {
    const upsertBio = vi.fn().mockResolvedValue({ error: null });
    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "workouts_log") {
          return {
            select: () => ({
              eq: () => ({ in: vi.fn().mockResolvedValue({ data: [], error: null }) }),
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          };
        }
        if (table === "biometrics_daily") {
          return {
            select: () => ({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
              gt: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
                  }),
                }),
              }),
            }),
            upsert: upsertBio,
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const req = new Request("http://localhost:3000/api/sync/import-files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        files: [
          {
            name: "sleep-2026.json",
            content: [{ dateOfSleep: "2026-11-28", minutesAsleep: 440, efficiency: 91 }],
          },
          {
            name: "rhr-2026.json",
            content: [{ dateTime: "11/28/26 00:00:00", value: { value: 48 } }],
          },
        ],
      }),
    });

    const res = await importFilesPost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      filesProcessed: number;
      syncedDays: number;
    };
    expect(json.ok).toBe(true);
    expect(json.filesProcessed).toBe(2);
    expect(json.syncedDays).toBe(1);
  });

  it("supports PascalCase Health Connect keys, records wrapper, and webhook test pings", async () => {
    const pascalPayload = {
      data: {
        SleepSession: [
          {
            startTime: "2026-11-28T23:30:00Z",
            endTime: "2026-11-29T07:00:00Z",
          },
        ],
        RestingHeartRate: [
          { time: "2026-11-29T06:00:00Z", beatsPerMinute: 47 },
        ],
        ExerciseSession: [
          {
            exerciseType: "RUNNING",
            startTime: "2026-11-29T08:00:00Z",
            endTime: "2026-11-29T08:40:00Z",
            distanceMeters: 7500,
          },
        ],
      },
    };
    const parsedPascal = parseUniversalHealthPayload(pascalPayload);
    expect(parsedPascal.dayBiometrics[0]).toMatchObject({
      date: "2026-11-29",
      sleep_total_min: 450,
      resting_hr: 47,
    });
    expect(parsedPascal.workouts[0]).toMatchObject({
      date: "2026-11-29",
      distance_km: 7.5,
      duration_min: 40,
    });

    const recordsPayload = {
      type: "SleepSession",
      records: [{ dateOfSleep: "2026-11-27", minutesAsleep: 410, efficiency: 90 }],
    };
    const parsedRecords = parseUniversalHealthPayload(recordsPayload);
    expect(parsedRecords.dayBiometrics[0]?.sleep_total_min).toBe(410);

    const pingRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-Webhook-Token": "test-hc-key" },
        body: JSON.stringify({ event: "test", test: true }),
      })
    );
    expect(pingRes.status).toBe(200);
    const pingBody = (await pingRes.json()) as { ok: boolean; ping: boolean };
    expect(pingBody.ok).toBe(true);
    expect(pingBody.ping).toBe(true);
    expect(getLastWebhookAttempt()?.status).toBe(200);
  });

  it("accetta raw Authorization, X-API-Key, query ?token= e traccia lunghezza errata su 401", async () => {
    const rawAuthRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { Authorization: '"test-hc-key"' },
        body: JSON.stringify({ ping: true }),
      })
    );
    expect(rawAuthRes.status).toBe(200);

    const apiKeyRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-API-Key": "test-hc-key" },
        body: JSON.stringify({ ping: true }),
      })
    );
    expect(apiKeyRes.status).toBe(200);

    const queryRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook?token=test-hc-key", {
        method: "POST",
        body: JSON.stringify({ ping: true }),
      })
    );
    expect(queryRes.status).toBe(200);

    const badRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook?foo=bar", {
        method: "POST",
        headers: { "X-Webhook-Token": "wrong" },
        body: JSON.stringify({ ping: true }),
      })
    );
    expect(badRes.status).toBe(401);
    const attempt = getLastWebhookAttempt();
    expect(attempt?.status).toBe(401);
    expect(attempt?.error).toContain("ricevuti 5 caratteri invece di 11");
    expect(attempt?.error).toContain("x-webhook-token");
    expect(attempt?.error).toContain("Query params ricevuti: foo");
    expect(attempt?.error).not.toContain("bar");

    const customHeaderRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-Custom-Header": "test-hc-key" },
        body: JSON.stringify({ ping: true }),
      })
    );
    expect(customHeaderRes.status).toBe(200);

    const keyQueryRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook?key=test-hc-key", {
        method: "POST",
        body: JSON.stringify({ ping: true }),
      })
    );
    expect(keyQueryRes.status).toBe(200);
  });

  it("parses official mcnaveen/health-connect-webhook flat JSON schema", () => {
    const officialPayload = {
      timestamp: "2026-11-29T08:00:00Z",
      app_version: "1.9.30",
      sleep: [
        {
          session_end_time: "2026-11-29T06:45:00Z",
          duration_seconds: 26400,
          stages: [
            {
              stage: "DEEP",
              start_time: "2026-11-29T00:00:00Z",
              end_time: "2026-11-29T01:30:00Z",
              duration_seconds: 5400,
            },
            {
              stage: "REM",
              start_time: "2026-11-29T03:00:00Z",
              end_time: "2026-11-29T04:45:00Z",
              duration_seconds: 6300,
            },
          ],
        },
      ],
      resting_heart_rate: [{ bpm: 48, time: "2026-11-29T06:40:00Z" }],
      heart_rate_variability: [
        {
          time: "2026-11-29T06:30:00Z",
          avg: 64.5,
          min: 55,
          max: 78,
          rmssd_millis: 64.5,
        },
      ],
      exercise: [
        {
          type: "RUNNING",
          start_time: "2026-11-29T07:00:00Z",
          end_time: "2026-11-29T07:45:00Z",
          duration_seconds: 2700,
          distance_meters: 9000,
          avg_heart_rate_bpm: 154,
        },
      ],
      hydration: [
        {
          liters: 0.75,
          start_time: "2026-11-29T08:00:00Z",
          end_time: "2026-11-29T08:01:00Z",
        },
      ],
      nutrition: [
        {
          start_time: "2026-11-29T08:15:00Z",
          end_time: "2026-11-29T08:30:00Z",
          calories: 520,
          protein_grams: 34,
          carbs_grams: 58,
          fat_grams: 14,
        },
      ],
    };

    const parsed = parseUniversalHealthPayload(officialPayload);
    expect(parsed.dayBiometrics).toHaveLength(1);
    expect(parsed.dayBiometrics[0]).toMatchObject({
      date: "2026-11-29",
      sleep_total_min: 440,
      sleep_deep_min: 90,
      sleep_rem_min: 105,
      resting_hr: 48,
      hrv_rmssd: 64.5,
    });
    expect(parsed.dayNutrition).toHaveLength(1);
    expect(parsed.dayNutrition[0]).toMatchObject({
      date: "2026-11-29",
      water_ml: 750,
      calories_kcal: 520,
      protein_g: 34,
      carbs_g: 58,
      fat_g: 14,
    });
    expect(parsed.workouts).toHaveLength(1);
    expect(parsed.workouts[0]).toMatchObject({
      date: "2026-11-29",
      type: "RUNNING",
      duration_min: 45,
      distance_km: 9,
      avg_hr: 154,
    });
  });

  it("risponde subito 200 OK su payload Test (test: true) senza scrivere record finti su Supabase", async () => {
    const res = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-Webhook-Token": "test-hc-key" },
        body: JSON.stringify({
          timestamp: "2026-11-29T10:06:52Z",
          app_version: "1.9.30",
          test: true,
          sleep: [
            {
              session_end_time: "2026-11-28T07:00:00Z",
              duration_seconds: 27000,
              stages: [],
            },
          ],
          exercise: [
            {
              type: "RUNNING",
              start_time: "2026-11-28T08:00:00Z",
              end_time: "2026-11-28T09:00:00Z",
              duration_seconds: 3600,
              distance_meters: 5420,
              avg_heart_rate_bpm: 152,
            },
          ],
        }),
      })
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      ping: boolean;
      parsedDays: number;
      parsedWorkouts: number;
    };
    expect(body.ok).toBe(true);
    expect(body.ping).toBe(true);
    expect(body.parsedDays).toBe(1);
    expect(body.parsedWorkouts).toBe(1);
    expect(mockGetSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it("maps AndroidX numeric sleep stages (5=DEEP, 6=REM, 1=AWAKE) and exercise codes (79=WALKING, 56=RUNNING)", () => {
    const numericPayload = {
      sleep: [
        {
          session_end_time: "2026-11-29T07:00:00Z",
          duration_seconds: 28800,
          stages: [
            { stage: 1, duration_seconds: 600 },
            { stage: 5, duration_seconds: 5400 },
            { stage: 6, duration_seconds: 6300 },
          ],
        },
      ],
      exercise: [
        {
          type: "79",
          title: "Camminata",
          start_time: "2026-11-28T17:00:00Z",
          end_time: "2026-11-28T17:30:00Z",
          duration_seconds: 1800,
          distance_meters: 2100,
          avg_heart_rate_bpm: 102,
        },
        {
          type: 56,
          start_time: "2026-11-29T08:00:00Z",
          end_time: "2026-11-29T08:40:00Z",
          duration_seconds: 2400,
          distance_meters: 7200,
          avg_heart_rate_bpm: 155,
        },
      ],
    };

    const parsed = parseUniversalHealthPayload(numericPayload);
    expect(parsed.dayBiometrics[0]).toMatchObject({
      date: "2026-11-29",
      sleep_total_min: 470, // 480 min a letto minus 10 min AWAKE (stage 1)
      sleep_deep_min: 90,
      sleep_rem_min: 105,
      sleep_efficiency: 97.9,
    });
    expect(parsed.workouts).toHaveLength(2);
    expect(parsed.workouts[0]?.type).toBe("WALKING");
    expect(parsed.workouts[1]?.type).toBe("RUNNING");

    const lightPayload = {
      sleep: [
        {
          session_end_time: "2026-11-29T07:00:00Z",
          duration_seconds: 30000, // 500 min total in bed
          stages: [
            { stage: 4, duration_seconds: 12000 }, // LIGHT 200m
            { stage: 5, duration_seconds: 5400 },  // DEEP 90m
            { stage: 6, duration_seconds: 6600 },  // REM 110m
            { stage: 1, duration_seconds: 6000 },  // AWAKE 100m
          ],
        },
      ],
    };
    const parsedLight = parseUniversalHealthPayload(lightPayload);
    expect(parsedLight.dayBiometrics[0]).toMatchObject({
      date: "2026-11-29",
      sleep_total_min: 400, // 200 + 90 + 110 (esclusi 100m AWAKE)
      sleep_deep_min: 90,
      sleep_rem_min: 110,
      sleep_efficiency: 80,
    });
  });

  it("returns 200 OK for Custom HTTP notification payload { title, message } without overwriting lastWebhookAttempt", async () => {
    const pingRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-Webhook-Token": "test-hc-key" },
        body: JSON.stringify({ event: "test", test: true }),
      })
    );
    expect(pingRes.status).toBe(200);
    const beforeAttempt = getLastWebhookAttempt();
    expect(beforeAttempt?.status).toBe(200);

    const notifRes = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-Webhook-Token": "test-hc-key" },
        body: JSON.stringify({ title: "Sync complete", message: "Done" }),
      })
    );
    expect(notifRes.status).toBe(200);
    const body = (await notifRes.json()) as { ok: boolean; notificationAck: boolean };
    expect(body.ok).toBe(true);
    expect(body.notificationAck).toBe(true);
    expect(getLastWebhookAttempt()).toEqual(beforeAttempt);
  });

  it("averages multiple HRV samples, prefers sleep sessions with stages over stage-less Bedtime sessions, and avoids hardcoded 71.5/52 defaults", async () => {
    const parsed = parseUniversalHealthPayload({
      sleep: [
        {
          session_end_time: "2026-11-29T07:00:00Z",
          duration_seconds: 28800, // 480 min LIGHT+DEEP+REM+AWAKE
          stages: [
            { stage: 4, duration_seconds: 12000 }, // 200m
            { stage: 5, duration_seconds: 5400 },  // 90m
            { stage: 6, duration_seconds: 6600 },  // 110m
            { stage: 1, duration_seconds: 4800 },  // 80m awake -> total asleep = 400m
          ],
        },
        {
          session_end_time: "2026-11-29T08:23:00Z",
          duration_seconds: 30180, // 503 min stage-less phone bedtime session
          stages: [],
        },
      ],
      heart_rate_variability: [
        { time: "2026-11-29T02:00:00Z", rmssd_millis: 60 },
        { time: "2026-11-29T04:00:00Z", rmssd_millis: 80 },
        { time: "2026-11-29T06:00:00Z", rmssd_millis: 100 },
      ],
    });

    expect(parsed.dayBiometrics).toHaveLength(1);
    expect(parsed.dayBiometrics[0]).toMatchObject({
      date: "2026-11-29",
      sleep_total_min: 400,
      sleep_deep_min: 90,
      sleep_rem_min: 110,
      hrv_rmssd: 80,
    });

    const upsertBio = vi.fn().mockResolvedValue({ error: null });
    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "workouts_log") {
          return {
            select: () => ({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          };
        }
        if (table === "biometrics_daily") {
          return {
            select: () => ({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
              gt: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
                  }),
                }),
              }),
            }),
            upsert: upsertBio,
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const res = await hcWebhookPost(
      new NextRequest("http://localhost:3000/api/sync/hc-webhook", {
        method: "POST",
        headers: { "X-Webhook-Token": "test-hc-key" },
        body: JSON.stringify({
          heart_rate_variability: [
            { time: "2026-11-29T05:00:00Z", rmssd_millis: 72.5 },
          ],
        }),
      })
    );
    expect(res.status).toBe(200);
    const savedRows = upsertBio.mock.calls[0]?.[0] as Array<{
      resting_hr: number;
      weight_kg: number;
      sleep_efficiency: number;
    }>;
    expect(savedRows[0]?.resting_hr).toBe(0);
    expect(savedRows[0]?.weight_kg).toBe(0);
    expect(savedRows[0]?.sleep_efficiency).toBe(0);
  });
});
