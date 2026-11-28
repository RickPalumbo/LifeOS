import OpenAI from "openai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDecisionStateVector,
  calculateAcwr,
  calculateNutritionBalance,
  calculateReadinessScore,
  computeDigestiveLockUntil,
  determineMaxAllowedIntensity,
} from "@/lib/decision-engine/scoring";
import {
  findCandidateSlotsForDate,
  findCandidateSlotsFromInputs,
} from "@/lib/decision-engine/slotFinder";
import {
  buildDeterministicFallbackPlan,
  cleanModelJsonResponse,
  enforceDecisionGuardrails,
  synthesizeDailyPlan,
} from "@/lib/decision-engine/synthesizer";
import { mapWmoWeatherCode } from "@/lib/decision-engine/weather";
import { DailyPlanOutputSchema } from "@/lib/schemas/lifeos.schema";
import { buildRomeIso, shiftDateString } from "@/lib/time";
import type {
  BiometricsDailyRow,
  CalendarEventSummary,
  DailyPlanOutput,
  DecisionStateVector,
  NutritionLogRow,
  WeatherHourlyPoint,
  WeatherSummary,
} from "@/types/lifeos";

const mockGetTodayEvents = vi.fn();

vi.mock("@/lib/google-calendar", () => ({
  getTodayEvents: (...args: unknown[]) => mockGetTodayEvents(...args),
}));

function makeBiometricsRow(
  date: string,
  overrides: Partial<BiometricsDailyRow> = {}
): BiometricsDailyRow {
  return {
    date,
    sleep_total_min: 450,
    sleep_deep_min: 90,
    sleep_rem_min: 100,
    sleep_efficiency: 90,
    resting_hr: 50,
    hrv_rmssd: 65,
    weight_kg: 70,
    training_load_au: 300,
    distance_km: 8,
    ...overrides,
  };
}

function makeHourlyWeather(
  date: string,
  overridesByHour: Record<
    number,
    Partial<Omit<WeatherHourlyPoint, "timeIso">>
  > = {}
): WeatherSummary {
  const hourly: WeatherHourlyPoint[] = [];
  for (let h = 7; h <= 21; h += 1) {
    const custom = overridesByHour[h] ?? {};
    hourly.push({
      timeIso: buildRomeIso(date, h, 0, 0),
      temperatureC: custom.temperatureC ?? 12,
      precipitationProbability: custom.precipitationProbability ?? 10,
      weatherCode: custom.weatherCode ?? 1,
      weatherLabel: custom.weatherLabel ?? "Poco nuvoloso",
    });
  }
  return {
    locationName: "Milano - Città Studi",
    latitude: 45.4781,
    longitude: 9.2277,
    currentTempC: 12,
    minTempC: 10,
    maxTempC: 15,
    maxRainProbability: Math.max(
      ...hourly.map((point) => point.precipitationProbability)
    ),
    summaryLabel: "Poco nuvoloso",
    hourly,
  };
}

function makeMockOpenAI(
  createImpl: (...args: unknown[]) => Promise<unknown>
): OpenAI {
  return {
    chat: {
      completions: {
        create: createImpl,
      },
    },
  } as unknown as OpenAI;
}

describe("Decision Engine — scoring.ts", () => {
  it("computes baseline readiness and handles empty history fallback", () => {
    const today = makeBiometricsRow("2026-11-27");
    const history14d = Array.from({ length: 14 }, (_, idx) =>
      makeBiometricsRow(shiftDateString("2026-11-27", -(idx + 1)))
    );

    const withHistory = calculateReadinessScore({ today, history14d });
    expect(withHistory.readinessScore).toBe(90);
    expect(withHistory.breakdown.sleepComponent).toBe(45);
    expect(withHistory.breakdown.rhrComponent).toBe(45);
    expect(withHistory.breakdown.fatiguePenalty).toBe(0);

    const emptyHistory = calculateReadinessScore({ today, history14d: [] });
    expect(emptyHistory.readinessScore).toBe(90);
  });

  it("penalizes sleep deficit, RHR elevation, and yesterday heavy run", () => {
    const history14d = Array.from({ length: 14 }, (_, idx) =>
      makeBiometricsRow(shiftDateString("2026-11-27", -(idx + 1)), {
        sleep_total_min: 480,
        resting_hr: 50,
      })
    );

    // 360 min sleep => (360/480)*45 = 33.75
    // RHR 54 => 45 - (54-50)*6 = 21
    // Yesterday 14 km => -15 penalty
    // Total = round(33.75 + 21 - 15) = 40
    const today = makeBiometricsRow("2026-11-27", {
      sleep_total_min: 360,
      resting_hr: 54,
    });
    const yesterday = makeBiometricsRow("2026-11-26", {
      distance_km: 14,
      training_load_au: 500,
    });

    const result = calculateReadinessScore({ today, history14d, yesterday });
    expect(result.breakdown.sleepComponent).toBe(33.75);
    expect(result.breakdown.rhrComponent).toBe(21);
    expect(result.breakdown.fatiguePenalty).toBe(15);
    expect(result.readinessScore).toBe(40);

    // Also triggers 15-pt penalty when training_load_au > 600 even if distance <= 12
    const highLoadYesterday = makeBiometricsRow("2026-11-26", {
      distance_km: 10,
      training_load_au: 650,
    });
    const resultHighAu = calculateReadinessScore({
      today,
      history14d,
      yesterday: highLoadYesterday,
    });
    expect(resultHighAu.breakdown.fatiguePenalty).toBe(15);
    expect(resultHighAu.readinessScore).toBe(40);
  });

  it("calculates ACWR and enforces intensity guardrails accurately", () => {
    // 21 older days at 200 AU + 7 recent days at 400 AU
    // chronicLoad28d = (21*200 + 7*400)/4 = 7000/4 = 1750
    // acuteLoad7d = 2800 => acwr = 2800 / 1750 = 1.60
    const last28Days: BiometricsDailyRow[] = [];
    for (let i = 0; i < 28; i += 1) {
      const date = shiftDateString("2026-11-27", -i);
      last28Days.push(
        makeBiometricsRow(date, {
          training_load_au: i < 7 ? 400 : 200,
        })
      );
    }

    const acwrRes = calculateAcwr(last28Days);
    expect(acwrRes.acuteLoad7d).toBe(2800);
    expect(acwrRes.chronicLoad28d).toBe(1750);
    expect(acwrRes.acwr).toBe(1.6);

    expect(determineMaxAllowedIntensity(90, 1.36)).toBe("REST_OR_RECOVERY");
    expect(determineMaxAllowedIntensity(49, 1.0)).toBe("REST_OR_RECOVERY");
    expect(determineMaxAllowedIntensity(75, 0.8)).toBe("QUALITY_RUN");
    expect(determineMaxAllowedIntensity(85, 1.2)).toBe("QUALITY_RUN");
    expect(determineMaxAllowedIntensity(74, 1.0)).toBe("EASY_RUN");
    expect(determineMaxAllowedIntensity(85, 1.25)).toBe("EASY_RUN");
    expect(determineMaxAllowedIntensity(85, 0.75)).toBe("EASY_RUN");
  });

  it("calculates nutrition balance and 90-min digestive lock", () => {
    const nutrition: NutritionLogRow = {
      date: "2026-11-27",
      calories_kcal: 1200,
      carbs_g: 150,
      protein_g: 80,
      fat_g: 30,
      water_ml: 1500,
      last_meal_at: "2026-11-27T12:30:00+01:00",
    };

    const qualityBalance = calculateNutritionBalance({
      weightKg: 70,
      maxAllowedIntensity: "QUALITY_RUN",
      nutrition,
    });
    // base = 2170, run = round(70 * 12 * 1.03) = 865 => target = 3035
    // protein = round(70*1.8) = 126, fat = round(70*0.8) = 56
    // carbs = round((3035 - 126*4 - 56*9)/4) = round((3035 - 504 - 504)/4) = round(2027/4) = 507
    expect(qualityBalance.baseKcal).toBe(2170);
    expect(qualityBalance.estimatedRunKcal).toBe(865);
    expect(qualityBalance.targetCaloriesKcal).toBe(3035);
    expect(qualityBalance.targetProteinG).toBe(126);
    expect(qualityBalance.targetFatG).toBe(56);
    expect(qualityBalance.targetCarbsG).toBe(507);
    expect(qualityBalance.remainingCaloriesKcal).toBe(1835);
    expect(qualityBalance.remainingCarbsG).toBe(357);
    expect(qualityBalance.remainingProteinG).toBe(46);
    expect(qualityBalance.remainingFatG).toBe(26);

    // Over-consumption clamps remaining values at 0
    const overEaten = calculateNutritionBalance({
      weightKg: 70,
      maxAllowedIntensity: "REST_OR_RECOVERY",
      nutrition: {
        ...nutrition,
        calories_kcal: 5000,
        carbs_g: 700,
        protein_g: 250,
        fat_g: 150,
      },
    });
    expect(overEaten.remainingCaloriesKcal).toBe(0);
    expect(overEaten.remainingCarbsG).toBe(0);
    expect(overEaten.remainingProteinG).toBe(0);
    expect(overEaten.remainingFatG).toBe(0);

    expect(computeDigestiveLockUntil("2026-11-27T12:30:00+01:00")).toBe(
      "2026-11-27T14:00:00+01:00"
    );
    expect(computeDigestiveLockUntil(null)).toBeNull();
  });
});

describe("Decision Engine — slotFinder.ts & weather.ts", () => {
  beforeEach(() => {
    mockGetTodayEvents.mockReset();
  });

  it("maps WMO weather codes to Italian labels", () => {
    expect(mapWmoWeatherCode(0)).toBe("Sereno");
    expect(mapWmoWeatherCode(2)).toBe("Poco nuvoloso");
    expect(mapWmoWeatherCode(45)).toBe("Nebbia");
    expect(mapWmoWeatherCode(61)).toBe("Pioggia");
    expect(mapWmoWeatherCode(95)).toBe("Temporale");
  });

  it("excludes calendar conflicts, enforces 75-min minimum & digestive lock, and avoids meal windows", () => {
    const date = "2026-11-27";
    const weather = makeHourlyWeather(date);

    // Busy: 07:00-10:00, 11:10-12:30 (leaves only 70 min gap 10:00-11:10 -> excluded!),
    // and digestiveLockUntil = 14:30.
    // Remaining open window: 14:30-21:30.
    const existingEvents: CalendarEventSummary[] = [
      {
        id: "e1",
        summary: "Lezione mattina",
        startIso: buildRomeIso(date, 7, 0),
        endIso: buildRomeIso(date, 10, 0),
        isLifeOS: false,
      },
      {
        id: "e2",
        summary: "Meeting",
        startIso: buildRomeIso(date, 11, 10),
        endIso: buildRomeIso(date, 12, 30),
        isLifeOS: false,
      },
    ];

    const slots = findCandidateSlotsFromInputs({
      date,
      existingEvents,
      digestiveLockUntil: buildRomeIso(date, 14, 30),
      weather,
      nowIso: buildRomeIso(date, 8, 0),
    });

    expect(slots.length).toBeGreaterThan(0);
    expect(slots.length).toBeLessThanOrEqual(5);
    for (const slot of slots) {
      expect(slot.durationMin).toBe(75);
      expect(new Date(slot.startIso).getTime()).toBeGreaterThanOrEqual(
        new Date(buildRomeIso(date, 14, 30)).getTime()
      );
      expect(slot.overlapsMealWindow).toBe(false);
    }
  });

  it("falls back to meal-overlapping slots only when zero non-meal slots exist", () => {
    const date = "2026-11-27";
    const weather = makeHourlyWeather(date);

    // Only free window is 12:15-13:45 (overlaps lunch 12:30-13:30)
    const existingEvents: CalendarEventSummary[] = [
      {
        id: "morning",
        summary: "Morning block",
        startIso: buildRomeIso(date, 7, 0),
        endIso: buildRomeIso(date, 12, 15),
        isLifeOS: false,
      },
      {
        id: "afternoon",
        summary: "Afternoon block",
        startIso: buildRomeIso(date, 13, 45),
        endIso: buildRomeIso(date, 21, 30),
        isLifeOS: false,
      },
    ];

    const slots = findCandidateSlotsFromInputs({
      date,
      existingEvents,
      digestiveLockUntil: null,
      weather,
      nowIso: buildRomeIso(date, 7, 0),
    });

    expect(slots).toHaveLength(1);
    expect(slots[0]!.overlapsMealWindow).toBe(true);
    expect(slots[0]!.score).toBeLessThanOrEqual(70);
  });

  it("penalizes heavy rain (>60%) and darkness when dry daylight slots exist", () => {
    const date = "2026-11-27";
    const weather = makeHourlyWeather(date, {
      9: { precipitationProbability: 85, weatherCode: 65, weatherLabel: "Pioggia" },
      10: { precipitationProbability: 85, weatherCode: 65, weatherLabel: "Pioggia" },
      15: { precipitationProbability: 5, weatherCode: 0, weatherLabel: "Sereno", temperatureC: 13 },
      18: { precipitationProbability: 5, weatherCode: 0, weatherLabel: "Sereno", temperatureC: 11 },
    });

    // Three isolated 75-min non-meal windows: 09:00 (rainy), 15:00 (dry daylight), 18:30 (dry dark)
    const existingEvents: CalendarEventSummary[] = [
      {
        id: "b1",
        summary: "Busy",
        startIso: buildRomeIso(date, 7, 0),
        endIso: buildRomeIso(date, 9, 0),
        isLifeOS: false,
      },
      {
        id: "b2",
        summary: "Busy",
        startIso: buildRomeIso(date, 10, 15),
        endIso: buildRomeIso(date, 15, 0),
        isLifeOS: false,
      },
      {
        id: "b3",
        summary: "Busy",
        startIso: buildRomeIso(date, 16, 15),
        endIso: buildRomeIso(date, 18, 30),
        isLifeOS: false,
      },
      {
        id: "b4",
        summary: "Busy",
        startIso: buildRomeIso(date, 19, 45),
        endIso: buildRomeIso(date, 21, 30),
        isLifeOS: false,
      },
    ];

    const slots = findCandidateSlotsFromInputs({
      date,
      existingEvents,
      digestiveLockUntil: null,
      weather,
      nowIso: buildRomeIso(date, 7, 0),
    });

    expect(slots).toHaveLength(3);
    // Dry daylight 15:00 first (score 100), dry dark 18:30 second (score 75), rainy 09:00 last (score 60)
    expect(slots[0]!.startIso).toBe(buildRomeIso(date, 15, 0));
    expect(slots[0]!.score).toBe(100);
    expect(slots[1]!.startIso).toBe(buildRomeIso(date, 18, 30));
    expect(slots[1]!.score).toBe(75);
    expect(slots[2]!.startIso).toBe(buildRomeIso(date, 9, 0));
    expect(slots[2]!.score).toBe(60);
  });

  it("integrates mocked @/lib/google-calendar in findCandidateSlotsForDate", async () => {
    const date = "2099-05-10";
    mockGetTodayEvents.mockResolvedValue({
      connected: true,
      events: [
        {
          id: "g1",
          summary: "Brunch",
          startIso: buildRomeIso(date, 10, 0),
          endIso: buildRomeIso(date, 12, 0),
          isLifeOS: false,
        },
      ],
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("offline")) as unknown as typeof fetch;

    try {
      const result = await findCandidateSlotsForDate(date, null);
      expect(result.calendarConnected).toBe(true);
      expect(result.existingCalendarEvents).toHaveLength(1);
      expect(result.weatherSummary.summaryLabel).toBe(
        "Dati meteo non disponibili"
      );
      expect(result.candidateSlots.length).toBeGreaterThan(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Decision Engine — synthesizer.ts", () => {
  function makeSampleState(
    overrides: Partial<DecisionStateVector> = {}
  ): DecisionStateVector {
    const date = "2026-11-27";
    const today = makeBiometricsRow(date);
    const weatherSummary = makeHourlyWeather(date);
    const candidateSlots = findCandidateSlotsFromInputs({
      date,
      existingEvents: [],
      digestiveLockUntil: null,
      weather: weatherSummary,
      nowIso: buildRomeIso(date, 7, 0),
    });

    const base = buildDecisionStateVector({
      date,
      today,
      last28Days: [today],
      nutrition: null,
      candidateSlots,
      weatherSummary,
    });

    return { ...base, ...overrides };
  }

  it("strips <think> blocks and markdown json fences cleanly", () => {
    const raw = `<think>
      Sto analizzando readiness e slot disponibili...
    </think>
    \`\`\`json
    { "verdictColor": "GREEN", "ok": true }
    \`\`\`
    Note finali.`;

    expect(cleanModelJsonResponse(raw)).toBe(
      `{ "verdictColor": "GREEN", "ok": true }`
    );
  });

  it("recovers via 1 automatic retry when the first LLM response is invalid", async () => {
    const state = makeSampleState({ maxAllowedIntensity: "QUALITY_RUN" });
    const bestSlot = state.candidateSlots[0]!;

    const validPlan: DailyPlanOutput = {
      verdictColor: "GREEN",
      runDecision: {
        action: "QUALITY_RUN",
        title: "Qualità 12 km Passo Mezza",
        targetDistanceKm: 12,
        targetDurationMin: 65,
        targetPaceMinKm: "5:25/km",
        recommendedSlot: {
          startIso: bestSlot.startIso,
          endIso: bestSlot.endIso,
        },
        rationale: "Ottimo recupero e finestra meteo asciutta.",
      },
      nutritionPlan: {
        adjustedCaloriesKcal: 3035,
        remainingCarbsG: 507,
        remainingProteinG: 126,
        remainingFatG: 56,
        preRunFueling: "Banana 40 min prima.",
        nextMealAdvice: "Riso e pollo post-corsa.",
      },
      proposedCalendarEvents: [
        {
          title: "[LifeOS] Corsa Qualità 12 km",
          description: "12 km passo 5:25/km",
          startIso: bestSlot.startIso,
          endIso: bestSlot.endIso,
          category: "RUN",
        },
      ],
    };

    const createMock = vi
      .fn()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: "<think>oops</think> not valid json {{{",
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: `<think>retry</think>\n\`\`\`json\n${JSON.stringify(validPlan)}\n\`\`\``,
            },
          },
        ],
      });

    const result = await synthesizeDailyPlan(state, {
      client: makeMockOpenAI(createMock),
      model: "perplexity/decider-v1.3:free",
    });

    expect(createMock).toHaveBeenCalledTimes(2);
    expect(result.source).toBe("perplexity-decider-v1.3");
    expect(result.plan.runDecision.action).toBe("QUALITY_RUN");
  });

  it("clamps model output with enforceDecisionGuardrails when maxAllowedIntensity or slot is violated", () => {
    const stateRest = makeSampleState({
      maxAllowedIntensity: "REST_OR_RECOVERY",
      readinessScore: 42,
      acwr: 1.45,
    });

    const aggressivePlan: DailyPlanOutput = {
      verdictColor: "GREEN",
      runDecision: {
        action: "QUALITY_RUN",
        title: "Ripetute intense 12 km",
        targetDistanceKm: 12,
        targetDurationMin: 65,
        targetPaceMinKm: "5:05/km",
        recommendedSlot: {
          startIso: "2026-11-27T01:00:00+01:00",
          endIso: "2026-11-27T02:15:00+01:00",
        },
        rationale: "Spingi forte.",
      },
      nutritionPlan: {
        adjustedCaloriesKcal: 2170,
        remainingCarbsG: 290,
        remainingProteinG: 126,
        remainingFatG: 56,
        preRunFueling: "Gel.",
        nextMealAdvice: "Pasta.",
      },
      proposedCalendarEvents: [
        {
          title: "[LifeOS] Corsa Qualità",
          description: "Ripetute",
          startIso: "2026-11-27T01:00:00+01:00",
          endIso: "2026-11-27T02:15:00+01:00",
          category: "RUN",
        },
      ],
    };

    const clampedRest = enforceDecisionGuardrails(aggressivePlan, stateRest);
    expect(clampedRest.verdictColor).toBe("RED");
    expect(clampedRest.runDecision.action).toBe("REST");
    expect(clampedRest.runDecision.targetDistanceKm).toBe(0);
    expect(clampedRest.runDecision.recommendedSlot).toBeNull();
    expect(clampedRest.proposedCalendarEvents).toHaveLength(0);

    const stateEasy = makeSampleState({
      maxAllowedIntensity: "EASY_RUN",
      readinessScore: 68,
      acwr: 1.1,
    });
    const clampedEasy = enforceDecisionGuardrails(aggressivePlan, stateEasy);
    expect(clampedEasy.verdictColor).toBe("YELLOW");
    expect(clampedEasy.runDecision.action).toBe("EASY_RUN");
    expect(clampedEasy.runDecision.targetDistanceKm).toBeLessThanOrEqual(8);
    expect(clampedEasy.runDecision.recommendedSlot).toEqual({
      startIso: stateEasy.candidateSlots[0]!.startIso,
      endIso: stateEasy.candidateSlots[0]!.endIso,
    });
    expect(clampedEasy.proposedCalendarEvents[0]!.startIso).toBe(
      stateEasy.candidateSlots[0]!.startIso
    );
  });

  it("falls back deterministically when OpenRouter throws a 429 rate-limit error", async () => {
    const state = makeSampleState({
      maxAllowedIntensity: "QUALITY_RUN",
      readinessScore: 88,
      acwr: 1.0,
    });

    const rateLimitError = Object.assign(new Error("429 Too Many Requests"), {
      status: 429,
    });
    const createMock = vi.fn().mockRejectedValue(rateLimitError);

    const result = await synthesizeDailyPlan(state, {
      client: makeMockOpenAI(createMock),
    });

    expect(result.source).toBe("deterministic-fallback");
    expect(result.modelUsed).toBe("deterministic-fallback");
    expect(DailyPlanOutputSchema.safeParse(result.plan).success).toBe(true);
    expect(result.plan.verdictColor).toBe("GREEN");
    expect(result.plan.runDecision.action).toBe("QUALITY_RUN");
    expect(result.plan.runDecision.targetPaceMinKm).toBe("5:25/km");

    // Also verify fallback builder directly for REST_OR_RECOVERY
    const restFallback = buildDeterministicFallbackPlan(
      makeSampleState({
        maxAllowedIntensity: "REST_OR_RECOVERY",
        readinessScore: 40,
        acwr: 1.5,
      })
    );
    expect(restFallback.verdictColor).toBe("RED");
    expect(restFallback.runDecision.action).toBe("REST");
    expect(restFallback.runDecision.recommendedSlot).toBeNull();
  });

  it("falls back to secondary OpenRouter model when primary model fails", async () => {
    const state = makeSampleState({
      maxAllowedIntensity: "QUALITY_RUN",
      readinessScore: 86,
      acwr: 1.0,
    });

    const validJson = JSON.stringify({
      verdictColor: "GREEN",
      runDecision: {
        action: "QUALITY_RUN",
        title: "Qualità 12 km Passo Mezza",
        targetDistanceKm: 12,
        targetDurationMin: 65,
        targetPaceMinKm: "5:25/km",
        recommendedSlot: {
          startIso: state.candidateSlots[0]!.startIso,
          endIso: state.candidateSlots[0]!.endIso,
        },
        rationale: "Readiness alta.",
      },
      nutritionPlan: {
        adjustedCaloriesKcal: 3000,
        remainingCarbsG: 340,
        remainingProteinG: 120,
        remainingFatG: 55,
        preRunFueling: "Banana 45 min prima.",
        nextMealAdvice: "Riso e pollo.",
      },
      proposedCalendarEvents: [
        {
          title: "[LifeOS] Corsa Qualità 12 km",
          description: "Ritmo sub-2h",
          startIso: state.candidateSlots[0]!.startIso,
          endIso: state.candidateSlots[0]!.endIso,
          category: "RUN",
        },
      ],
    });

    const createMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("404 No endpoints found for primary"))
      .mockResolvedValueOnce({
        choices: [{ message: { content: validJson } }],
      });

    const result = await synthesizeDailyPlan(state, {
      client: makeMockOpenAI(createMock),
      model: "perplexity/decider-v1.3:free",
      fallbackModel: "google/gemma-4-31b-it:free",
    });

    expect(createMock).toHaveBeenCalledTimes(2);
    expect(result.modelUsed).toBe("google/gemma-4-31b-it:free");
    expect(result.plan.runDecision.action).toBe("QUALITY_RUN");
  });

  it("synthesizes a [LifeOS] calendar event if model omits proposedCalendarEvents on a non-REST day", () => {
    const state = makeSampleState({
      maxAllowedIntensity: "EASY_RUN",
      readinessScore: 68,
      acwr: 1.05,
    });

    const planMissingEvent: DailyPlanOutput = {
      verdictColor: "YELLOW",
      runDecision: {
        action: "EASY_RUN",
        title: "Corsa Facile 8 km",
        targetDistanceKm: 8,
        targetDurationMin: 46,
        targetPaceMinKm: "5:45/km",
        recommendedSlot: {
          startIso: state.candidateSlots[0]!.startIso,
          endIso: state.candidateSlots[0]!.endIso,
        },
        rationale: "Recupero attivo aerobico.",
      },
      nutritionPlan: {
        adjustedCaloriesKcal: 2400,
        remainingCarbsG: 180,
        remainingProteinG: 90,
        remainingFatG: 40,
        preRunFueling: "Acqua e banana.",
        nextMealAdvice: "Riso e pollo.",
      },
      proposedCalendarEvents: [],
    };

    const guarded = enforceDecisionGuardrails(planMissingEvent, state);
    expect(guarded.proposedCalendarEvents).toHaveLength(1);
    expect(guarded.proposedCalendarEvents[0]!.category).toBe("RUN");
    expect(guarded.proposedCalendarEvents[0]!.title).toMatch(/^\[LifeOS\]/);
    expect(guarded.proposedCalendarEvents[0]!.startIso).toBe(
      state.candidateSlots[0]!.startIso
    );
  });
});
