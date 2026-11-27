import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DailyPlanRow,
  DecisionGenerateResponse,
} from "@/types/lifeos";

const {
  mockGetSupabaseAdminClient,
  mockIsSupabaseConfigured,
  mockInsertLifeOSEvents,
  mockGetTodayEvents,
  mockFetchMilanoWeather,
  mockSynthesizeDailyPlan,
} = vi.hoisted(() => ({
  mockGetSupabaseAdminClient: vi.fn(),
  mockIsSupabaseConfigured: vi.fn(() => true),
  mockInsertLifeOSEvents: vi.fn(),
  mockGetTodayEvents: vi.fn(),
  mockFetchMilanoWeather: vi.fn(),
  mockSynthesizeDailyPlan: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: mockGetSupabaseAdminClient,
  isSupabaseConfigured: mockIsSupabaseConfigured,
}));

vi.mock("@/lib/google-calendar", () => {
  class GoogleCalendarAuthError extends Error {
    readonly status = 401;
    constructor(message: string) {
      super(message);
      this.name = "GoogleCalendarAuthError";
    }
  }
  return {
    GoogleCalendarAuthError,
    insertLifeOSEvents: mockInsertLifeOSEvents,
    getTodayEvents: mockGetTodayEvents,
  };
});

vi.mock("@/lib/decision-engine/weather", () => ({
  fetchMilanoWeather: mockFetchMilanoWeather,
  mapWmoWeatherCode: vi.fn(() => "Sereno"),
}));

vi.mock("@/lib/decision-engine/synthesizer", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/decision-engine/synthesizer")
  >("@/lib/decision-engine/synthesizer");
  return {
    ...actual,
    synthesizeDailyPlan: mockSynthesizeDailyPlan,
  };
});

import { POST as approveCalendarPost } from "@/app/api/calendar/approve/route";
import { POST as generateDecisionPost } from "@/app/api/decision/generate/route";
import { POST as syncHealthPost } from "@/app/api/sync/health/route";
import { buildDeterministicFallbackPlan } from "@/lib/decision-engine/synthesizer";
import { GoogleCalendarAuthError } from "@/lib/google-calendar";

const VALID_HEALTH_PAYLOAD = {
  date: "2026-11-27",
  sleep: {
    totalMinutes: 435,
    deepMinutes: 90,
    remMinutes: 95,
    efficiencyScore: 91,
  },
  heart: {
    restingHr: 50,
    hrvRmssd: 62.5,
  },
  workouts: [
    {
      type: "RUNNING",
      durationMin: 45,
      distanceKm: 8.2,
      avgHr: 152,
      perceivedExertion: 6,
      timestamp: "2026-11-27T07:30:00+01:00",
    },
  ],
  nutrition: {
    caloriesKcal: 1500,
    carbsG: 190,
    proteinG: 95,
    fatG: 40,
    waterMl: 1800,
    lastMealTimestamp: "2026-11-27T13:05:00+01:00",
  },
  body: {
    weightKg: 71.5,
  },
};

describe("POST /api/sync/health", () => {
  const originalSyncKey = process.env.HEALTH_SYNC_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.HEALTH_SYNC_API_KEY = "test-lifeos-secret-key";
  });

  afterEach(() => {
    if (originalSyncKey === undefined) {
      delete process.env.HEALTH_SYNC_API_KEY;
    } else {
      process.env.HEALTH_SYNC_API_KEY = originalSyncKey;
    }
  });

  it("returns 500 when HEALTH_SYNC_API_KEY is not configured", async () => {
    delete process.env.HEALTH_SYNC_API_KEY;
    const req = new NextRequest("http://localhost:3000/api/sync/health", {
      method: "POST",
      body: JSON.stringify(VALID_HEALTH_PAYLOAD),
    });

    const res = await syncHealthPost(req);
    expect(res.status).toBe(500);
  });

  it("returns 401 when Bearer token is missing or invalid", async () => {
    const reqMissing = new NextRequest("http://localhost:3000/api/sync/health", {
      method: "POST",
      body: JSON.stringify(VALID_HEALTH_PAYLOAD),
    });
    expect((await syncHealthPost(reqMissing)).status).toBe(401);

    const reqWrong = new NextRequest("http://localhost:3000/api/sync/health", {
      method: "POST",
      headers: { Authorization: "Bearer wrong-key" },
      body: JSON.stringify(VALID_HEALTH_PAYLOAD),
    });
    expect((await syncHealthPost(reqWrong)).status).toBe(401);
  });

  it("returns 400 on invalid JSON or Zod validation failure", async () => {
    const reqInvalidJson = new NextRequest(
      "http://localhost:3000/api/sync/health",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-lifeos-secret-key" },
        body: "{bad-json",
      }
    );
    expect((await syncHealthPost(reqInvalidJson)).status).toBe(400);

    const reqInvalidSchema = new NextRequest(
      "http://localhost:3000/api/sync/health",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-lifeos-secret-key" },
        body: JSON.stringify({ date: "27-11-2026" }),
      }
    );
    const resSchema = await syncHealthPost(reqInvalidSchema);
    expect(resSchema.status).toBe(400);
    const body = (await resSchema.json()) as { error: string; details?: unknown };
    expect(body.error).toBe("Validation failed.");
    expect(body.details).toBeDefined();
  });

  it("returns 200 and upserts biometrics_daily and nutrition_logs on valid payload", async () => {
    const upsertBio = vi.fn().mockReturnValue({
      select: () => ({
        single: vi.fn().mockResolvedValue({
          data: { date: "2026-11-27", training_load_au: 270, distance_km: 8.2 },
          error: null,
        }),
      }),
    });
    const upsertNut = vi.fn().mockReturnValue({
      select: () => ({
        single: vi.fn().mockResolvedValue({
          data: { date: "2026-11-27", calories_kcal: 1500 },
          error: null,
        }),
      }),
    });

    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "biometrics_daily") {
          return { upsert: upsertBio };
        }
        if (table === "nutrition_logs") {
          return { upsert: upsertNut };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const req = new NextRequest("http://localhost:3000/api/sync/health", {
      method: "POST",
      headers: { Authorization: "Bearer test-lifeos-secret-key" },
      body: JSON.stringify(VALID_HEALTH_PAYLOAD),
    });

    const res = await syncHealthPost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; date: string };
    expect(json.ok).toBe(true);
    expect(json.date).toBe("2026-11-27");

    expect(upsertBio).toHaveBeenCalledWith(
      expect.objectContaining({
        date: "2026-11-27",
        training_load_au: 270,
        distance_km: 8.2,
      }),
      { onConflict: "date" }
    );
    expect(upsertNut).toHaveBeenCalledWith(
      expect.objectContaining({
        date: "2026-11-27",
        calories_kcal: 1500,
      }),
      { onConflict: "date" }
    );
  });
});

describe("POST /api/calendar/approve", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
  });

  const samplePlanRow: DailyPlanRow = {
    date: "2026-11-27",
    model_used: "perplexity/decider-v1.3:free",
    approved_on_calendar: false,
    state_vector: {
      date: "2026-11-27",
      readinessScore: 80,
      readinessBreakdown: {
        sleepComponent: 44,
        rhrComponent: 45,
        fatiguePenalty: 0,
        avgSleep14dMin: 440,
        avgRhr14dBpm: 50,
        todaySleepMin: 430,
        todayRhrBpm: 50,
        yesterdayDistanceKm: 8,
        yesterdayTrainingLoadAu: 300,
      },
      maxAllowedIntensity: "QUALITY_RUN",
      acwr: 1.0,
      acuteLoad7d: 1400,
      chronicLoad28d: 1400,
      nutritionBalance: {
        weightKg: 71,
        baseKcal: 2201,
        estimatedRunKcal: 878,
        targetCaloriesKcal: 3079,
        targetCarbsG: 493,
        targetProteinG: 128,
        targetFatG: 57,
        consumedCaloriesKcal: 1000,
        consumedCarbsG: 130,
        consumedProteinG: 60,
        consumedFatG: 25,
        remainingCaloriesKcal: 2079,
        remainingCarbsG: 363,
        remainingProteinG: 68,
        remainingFatG: 32,
        waterMl: 1400,
      },
      digestiveLockUntil: null,
      candidateSlots: [],
      weatherSummary: {
        locationName: "Milano - Città Studi",
        latitude: 45.4781,
        longitude: 9.2277,
        currentTempC: 12,
        minTempC: 8,
        maxTempC: 15,
        maxRainProbability: 10,
        summaryLabel: "Sereno",
        hourly: [],
      },
    },
    ai_plan: {
      verdictColor: "GREEN",
      runDecision: {
        action: "QUALITY_RUN",
        title: "Qualità 12 km",
        targetDistanceKm: 12,
        targetDurationMin: 65,
        targetPaceMinKm: "5:25/km",
        recommendedSlot: {
          startIso: "2026-11-27T16:00:00+01:00",
          endIso: "2026-11-27T17:15:00+01:00",
        },
        rationale: "Readiness ottimale.",
      },
      nutritionPlan: {
        adjustedCaloriesKcal: 3079,
        remainingCarbsG: 363,
        remainingProteinG: 68,
        remainingFatG: 32,
        preRunFueling: "Snack leggero.",
        nextMealAdvice: "Pasta e pollo.",
      },
      proposedCalendarEvents: [
        {
          title: "[LifeOS] Corsa Qualità 12 km",
          description: "Ritmo mezza maratona",
          startIso: "2026-11-27T16:00:00+01:00",
          endIso: "2026-11-27T17:15:00+01:00",
          category: "RUN",
        },
        {
          title: "[LifeOS] Cena Recupero",
          description: "Carboidrati + proteine",
          startIso: "2026-11-27T20:00:00+01:00",
          endIso: "2026-11-27T20:45:00+01:00",
          category: "MEAL",
        },
      ],
    },
  };

  it("returns 400 on malformed request payload and 404 when plan does not exist", async () => {
    const reqBad = new NextRequest("http://localhost:3000/api/calendar/approve", {
      method: "POST",
      body: JSON.stringify({ date: "not-a-date" }),
    });
    expect((await approveCalendarPost(reqBad)).status).toBe(400);

    mockGetSupabaseAdminClient.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    });

    const reqMissing = new NextRequest(
      "http://localhost:3000/api/calendar/approve",
      {
        method: "POST",
        body: JSON.stringify({ date: "2026-11-27" }),
      }
    );
    expect((await approveCalendarPost(reqMissing)).status).toBe(404);
  });

  it("returns 401 on GoogleCalendarAuthError and 200 when events are approved", async () => {
    const updateEq = vi.fn().mockResolvedValue({ error: null });
    mockGetSupabaseAdminClient.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: vi
              .fn()
              .mockResolvedValue({ data: samplePlanRow, error: null }),
          }),
        }),
        update: () => ({
          eq: updateEq,
        }),
      }),
    });

    mockInsertLifeOSEvents.mockRejectedValueOnce(
      new GoogleCalendarAuthError("Google Calendar is not connected.")
    );
    const reqUnauth = new NextRequest(
      "http://localhost:3000/api/calendar/approve",
      {
        method: "POST",
        body: JSON.stringify({ date: "2026-11-27" }),
      }
    );
    expect((await approveCalendarPost(reqUnauth)).status).toBe(401);

    mockInsertLifeOSEvents.mockResolvedValueOnce({
      insertedIds: ["gcal-event-1"],
    });
    const filteredEvents = [samplePlanRow.ai_plan.proposedCalendarEvents[0]!];
    const reqSuccess = new NextRequest(
      "http://localhost:3000/api/calendar/approve",
      {
        method: "POST",
        body: JSON.stringify({
          date: "2026-11-27",
          events: filteredEvents,
        }),
      }
    );

    const resOk = await approveCalendarPost(reqSuccess);
    expect(resOk.status).toBe(200);
    const body = (await resOk.json()) as {
      ok: boolean;
      insertedCount: number;
      insertedIds: string[];
      approvedOnCalendar: boolean;
    };
    expect(body).toEqual({
      ok: true,
      insertedCount: 1,
      insertedIds: ["gcal-event-1"],
      approvedOnCalendar: true,
    });
    expect(mockInsertLifeOSEvents).toHaveBeenCalledWith(filteredEvents);
    expect(updateEq).toHaveBeenCalledWith("date", "2026-11-27");
  });
});

describe("POST /api/decision/generate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
  });

  it("returns 422 when today biometrics are missing", async () => {
    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "biometrics_daily") {
          return {
            select: () => ({
              lte: () => ({
                order: () => ({
                  limit: vi.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        };
      },
    });

    const req = new Request("http://localhost:3000/api/decision/generate", {
      method: "POST",
      body: JSON.stringify({ date: "2026-11-27" }),
    });
    const res = await generateDecisionPost(req);
    expect(res.status).toBe(422);
  });

  it("coerces Postgres numeric strings, orchestrates scoring -> slotFinder -> synthesizer, and persists daily_plans", async () => {
    // Simulate Postgres numeric columns serialized as strings
    const rawBiometricsRows = [
      {
        date: "2026-11-27",
        sleep_total_min: 450,
        sleep_deep_min: 90,
        sleep_rem_min: 100,
        sleep_efficiency: "92.0",
        resting_hr: 49,
        hrv_rmssd: "65.5",
        weight_kg: "71.5",
        training_load_au: "0.0",
        distance_km: "0.0",
      },
      {
        date: "2026-11-26",
        sleep_total_min: 440,
        sleep_deep_min: 88,
        sleep_rem_min: 96,
        sleep_efficiency: "90.0",
        resting_hr: 50,
        hrv_rmssd: "62.0",
        weight_kg: "71.5",
        training_load_au: "320.0",
        distance_km: "8.5",
      },
    ];

    const rawNutritionRow = {
      date: "2026-11-27",
      calories_kcal: 900,
      carbs_g: "120.5",
      protein_g: "55.0",
      fat_g: "22.0",
      water_ml: 1200,
      last_meal_at: null,
    };

    const upsertDailyPlan = vi.fn().mockResolvedValue({ error: null });

    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "biometrics_daily") {
          return {
            select: () => ({
              lte: () => ({
                order: () => ({
                  limit: vi
                    .fn()
                    .mockResolvedValue({ data: rawBiometricsRows, error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "nutrition_logs") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: rawNutritionRow, error: null }),
              }),
            }),
          };
        }
        if (table === "daily_plans") {
          return { upsert: upsertDailyPlan };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    mockGetTodayEvents.mockResolvedValue({ connected: false, events: [] });
    mockFetchMilanoWeather.mockResolvedValue({
      locationName: "Milano - Città Studi",
      latitude: 45.4781,
      longitude: 9.2277,
      currentTempC: 13,
      minTempC: 9,
      maxTempC: 15,
      maxRainProbability: 5,
      summaryLabel: "Sereno",
      hourly: [
        {
          timeIso: "2026-11-27T10:00:00+01:00",
          temperatureC: 13,
          precipitationProbability: 5,
          weatherCode: 0,
          weatherLabel: "Sereno",
        },
      ],
    });
    mockSynthesizeDailyPlan.mockImplementation(async (state) => ({
      plan: buildDeterministicFallbackPlan(state),
      source: "deterministic-fallback",
      modelUsed: "deterministic-fallback",
    }));

    const req = new Request("http://localhost:3000/api/decision/generate", {
      method: "POST",
      body: JSON.stringify({ date: "2026-11-27" }),
    });

    const res = await generateDecisionPost(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as DecisionGenerateResponse;

    expect(body.date).toBe("2026-11-27");
    expect(typeof body.stateVector.nutritionBalance.weightKg).toBe("number");
    expect(body.stateVector.nutritionBalance.consumedCarbsG).toBe(120.5);
    expect(body.approvedOnCalendar).toBe(false);
    expect(upsertDailyPlan).toHaveBeenCalledTimes(1);
  });
});
