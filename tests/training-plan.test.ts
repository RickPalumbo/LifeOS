import { beforeEach, describe, expect, it, vi } from "vitest";
import { adaptPlannedSession } from "@/lib/training-plan/adapter";
import {
  computeRecentPaceDelta,
  computeSessionMatches,
} from "@/lib/training-plan/matcher";
import {
  formatSecondsToPace,
  parsePaceToSeconds,
} from "@/lib/training-plan/pace";
import { parseGeminiPlanDeterministically } from "@/lib/training-plan/parser";
import type { TrainingPlanSessionRow, WorkoutLogRow } from "@/types/lifeos";

const {
  mockGetSupabaseAdminClient,
  mockIsSupabaseConfigured,
  mockSyncAndMatchActiveTrainingPlan,
} = vi.hoisted(() => ({
  mockGetSupabaseAdminClient: vi.fn(),
  mockIsSupabaseConfigured: vi.fn(() => true),
  mockSyncAndMatchActiveTrainingPlan: vi
    .fn()
    .mockResolvedValue({ matchedCount: 1 }),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: mockGetSupabaseAdminClient,
  isSupabaseConfigured: mockIsSupabaseConfigured,
}));

vi.mock("@/lib/training-plan/matcher", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/training-plan/matcher")
  >("@/lib/training-plan/matcher");
  return {
    ...actual,
    syncAndMatchActiveTrainingPlan: mockSyncAndMatchActiveTrainingPlan,
  };
});

import { POST as importPlanPost } from "@/app/api/training-plan/import/route";

describe("Training plan pace, parser, matcher & adaptive engine", () => {
  it("parses pace strings and ranges accurately", () => {
    expect(parsePaceToSeconds("5:25/km")).toBe(325);
    expect(parsePaceToSeconds("5:20-5:30/km")).toBe(325);
    expect(formatSecondsToPace(320)).toBe("5:20/km");
  });

  it("parses a pasted Gemini Italian training week into structured blocks", () => {
    const raw = `
Settimana 1
Lunedì: Riposo completo
Martedì: Corsa Facile 8 km @ 5:50/km
Giovedì: Ripetute 6x1000m @ 5:05/km (recupero 2' jog)
Domenica: Lungo progressivo 15 km @ 5:35/km
`;
    const parsed = parseGeminiPlanDeterministically(
      raw,
      "2026-11-30",
      "Sub-2h Prep"
    );

    expect(parsed.name).toBe("Sub-2h Prep");
    expect(parsed.sessions).toHaveLength(4);

    const rest = parsed.sessions[0]!;
    expect(rest.sessionType).toBe("REST");
    expect(rest.targetDistanceKm).toBe(0);

    const intervals = parsed.sessions[2]!;
    expect(intervals.sessionType).toBe("INTERVALS");
    expect(intervals.targetPaceMinKm).toBe("5:05/km");
    expect(intervals.blocks.some((b) => b.phase === "INTERVAL" && b.repeat === 6)).toBe(
      true
    );

    const longRun = parsed.sessions[3]!;
    expect(longRun.sessionType).toBe("LONG_RUN");
    expect(longRun.targetDistanceKm).toBe(15);
  });

  it("matches Pixel Watch 4 runs to planned sessions (±1 day) and computes pace delta", () => {
    const sessions: TrainingPlanSessionRow[] = [
      {
        id: "s1",
        plan_id: "p1",
        date: "2026-11-26",
        week_number: 1,
        session_type: "EASY_RUN",
        title: "Corsa Facile 8 km",
        target_distance_km: 8,
        target_duration_min: 46,
        target_pace_min_km: "5:45/km",
        blocks: [],
        status: "PLANNED",
        matched_workout_id: null,
        actual_distance_km: null,
        actual_pace_min_km: null,
        pace_delta_sec_per_km: null,
        adaptation_note: null,
      },
      {
        id: "s2",
        plan_id: "p1",
        date: "2026-11-28",
        week_number: 1,
        session_type: "QUALITY_RUN",
        title: "Medio 10 km",
        target_distance_km: 10,
        target_duration_min: 54,
        target_pace_min_km: "5:25/km",
        blocks: [],
        status: "PLANNED",
        matched_workout_id: null,
        actual_distance_km: null,
        actual_pace_min_km: null,
        pace_delta_sec_per_km: null,
        adaptation_note: null,
      },
    ];

    const workouts: WorkoutLogRow[] = [
      {
        id: "w1",
        date: "2026-11-26",
        type: "RUNNING",
        duration_min: 44, // 5:30/km -> -15 s/km vs 5:45/km
        distance_km: 8,
        avg_hr: 146,
        perceived_exertion: 5,
        training_load_au: 220,
        performed_at: "2026-11-26T08:00:00+01:00",
        notes: null,
        source: "health_connect",
      },
      {
        id: "w2",
        date: "2026-11-29", // +1 day tolerance
        type: "RUNNING",
        duration_min: 30,
        distance_km: 5.5, // 55% -> PARTIAL
        avg_hr: 155,
        perceived_exertion: 6,
        training_load_au: 180,
        performed_at: "2026-11-29T09:00:00+01:00",
        notes: null,
        source: "health_connect",
      },
    ];

    const patches = computeSessionMatches(sessions, workouts);
    expect(patches).toHaveLength(2);
    expect(patches[0]).toMatchObject({
      sessionId: "s1",
      status: "COMPLETED",
      matched_workout_id: "w1",
      actual_pace_min_km: "5:30/km",
      pace_delta_sec_per_km: -15,
    });
    expect(patches[1]).toMatchObject({
      sessionId: "s2",
      status: "PARTIAL",
      matched_workout_id: "w2",
    });

    const recentDelta = computeRecentPaceDelta(
      [{ ...sessions[0]!, status: "COMPLETED", pace_delta_sec_per_km: -15 }],
      "2026-11-28"
    );
    expect(recentDelta).toBe(-15);
  });

  it("adapts planned sessions down under low readiness/ACWR and sharpens pace when beating target", () => {
    const qualitySession: TrainingPlanSessionRow = {
      id: "s-qual",
      plan_id: "p1",
      date: "2026-11-28",
      week_number: 1,
      session_type: "QUALITY_RUN",
      title: "Medio 12 km",
      target_distance_km: 12,
      target_duration_min: 65,
      target_pace_min_km: "5:25/km",
      blocks: [
        {
          label: "Blocco centrale",
          phase: "MAIN",
          distanceKm: 9,
          targetPaceMinKm: "5:25/km",
        },
      ],
      status: "PLANNED",
      matched_workout_id: null,
      actual_distance_km: null,
      actual_pace_min_km: null,
      pace_delta_sec_per_km: null,
      adaptation_note: null,
    };

    const restAdapted = adaptPlannedSession({
      session: qualitySession,
      readinessScore: 42,
      acwr: 1.4,
      maxAllowedIntensity: "REST_OR_RECOVERY",
      recentAvgPaceDeltaSecPerKm: null,
    });
    expect(restAdapted.wasAdapted).toBe(true);
    expect(restAdapted.sessionType).toBe("REST");
    expect(restAdapted.targetDistanceKm).toBe(0);

    const easyAdapted = adaptPlannedSession({
      session: qualitySession,
      readinessScore: 65,
      acwr: 1.15,
      maxAllowedIntensity: "EASY_RUN",
      recentAvgPaceDeltaSecPerKm: null,
    });
    expect(easyAdapted.wasAdapted).toBe(true);
    expect(easyAdapted.sessionType).toBe("EASY_RUN");
    expect(easyAdapted.targetDistanceKm).toBeLessThanOrEqual(8);
    expect(easyAdapted.targetPaceMinKm).toBe("5:45/km");

    const sharpened = adaptPlannedSession({
      session: qualitySession,
      readinessScore: 88,
      acwr: 1.0,
      maxAllowedIntensity: "QUALITY_RUN",
      recentAvgPaceDeltaSecPerKm: -12,
    });
    expect(sharpened.wasAdapted).toBe(true);
    expect(sharpened.targetPaceMinKm).toBe("5:20/km");
  });
});

describe("POST /api/training-plan/import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
    delete process.env.OPENROUTER_API_KEY;
  });

  it("imports a pasted Gemini plan, stores sessions, and triggers auto-matching", async () => {
    const createdPlan = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Mezza Sub-2h",
      goal: "Mezza maratona sub-2h",
      raw_source: "...",
      start_date: "2026-11-30",
      active: true,
      created_at: "2026-11-28T17:00:00Z",
    };

    mockGetSupabaseAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === "training_plans") {
          return {
            update: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
            insert: () => ({
              select: () => ({
                single: vi
                  .fn()
                  .mockResolvedValue({ data: createdPlan, error: null }),
              }),
            }),
          };
        }
        if (table === "training_plan_sessions") {
          return {
            insert: vi.fn().mockResolvedValue({ error: null }),
            select: () => ({
              eq: () => ({
                order: vi.fn().mockResolvedValue({
                  data: [
                    {
                      id: "s1",
                      plan_id: createdPlan.id,
                      date: "2026-12-01",
                      week_number: 1,
                      session_type: "EASY_RUN",
                      title: "Corsa Facile 8 km",
                      target_distance_km: "8.0",
                      target_duration_min: 46,
                      target_pace_min_km: "5:50/km",
                      blocks: [],
                      status: "COMPLETED",
                      matched_workout_id: "w1",
                      actual_distance_km: "8.1",
                      actual_pace_min_km: "5:44/km",
                      pace_delta_sec_per_km: -6,
                      adaptation_note: null,
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const res = await importPlanPost(
      new Request("http://localhost:3000/api/training-plan/import", {
        method: "POST",
        body: JSON.stringify({
          name: "Mezza Sub-2h",
          startDate: "2026-11-30",
          rawText: "Martedì: Corsa Facile 8 km @ 5:50/km\nDomenica: Lungo 14 km @ 5:40/km",
        }),
      })
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      ok: boolean;
      matchedCount: number;
      sessions: TrainingPlanSessionRow[];
    };
    expect(body.ok).toBe(true);
    expect(body.matchedCount).toBe(1);
    expect(body.sessions[0]!.target_distance_km).toBe(8);
  });

  it("parses multi-line Stramilano Gemini cards across year rollover, complex brackets, and RG tokens", () => {
    const stramilanoSnippet = `
Settimana 2 (24 – 29 Novembre)

Martedì 24 Novembre – Fartlek Breve
Distanza / Durata: ~7,5 km
Passo target: 2 km a 6:10 min/km + 6x [2' veloci a 5:15–5:20 min/km + 2' recupero a 6:15 min/km] + 1,5 km a 6:15 min/km
Sforzo percepito: RPE 4 nei tratti lenti / RPE 7–8 nei tratti veloci
Focus Tecnico / Cadenza: Transizione fluida a 170–172 spm.

Sabato 28 Novembre – Lungo Progressivo
Distanza / Durata: 10,5 km
Passo target: Primi 8 km a 6:05–6:15 min/km + ultimi 2,5 km a 5:40–5:45 min/km
Sforzo percepito: RPE 4–5 / RPE 6–7
Focus Tecnico / Cadenza: 164–170 spm.

Settimana 6 (22 – 27 Dicembre – Scarico Natalizio)

Martedì 22 Dicembre – Fartlek Elastico
Distanza / Durata: ~7,5 km
Passo target: 2 km a 6:15 min/km + 8x [1'30" a 5:15 min/km + 1'30" a 6:20 min/km] + 1,5 km a 6:20 min/km

Settimana 7 (29 Dicembre – 3 Gennaio)

Sabato 2 Gennaio – Lungo Continuo
Distanza / Durata: 15 km
Passo target: 15 km costanti a 6:05–6:15 min/km

Settimana 11 (26 – 31 Gennaio)

Martedì 26 Gennaio – Medio Variato
Distanza / Durata: 9 km
Passo target: 3 blocchi continui da [2 km a 5:35 min/km + 1 km a 6:05 min/km]

MACROCICLO 3: Fase Specifica & Ritmo Gara (Settimane 14–16)
(I ritmi "RG" seguenti verranno confermati su 5:35–5:40 min/km)

Settimana 14 (16 – 21 Febbraio)

Martedì 16 Febbraio – Ripetute Specifiche
Distanza / Durata: 10 km
Passo target: 1,5 km a 6:10 min/km + 2x 3000m a RG (recupero 1 km a 6:15 min/km) + 1,5 km a 6:15 min/km

Settimana 19 (23 – 27 Marzo – Settimana Gara)

Sabato 27 Marzo – GARA STRAMILANO HALF MARATHON
Distanza / Durata: 21,097 km
Passo target: Primi 3 km controllati a RG +5"/km; stabilizzarsi a RG dal km 4 al km 16; progressione negli ultimi 5 km in base alle energie residue
`;

    const parsed = parseGeminiPlanDeterministically(
      stramilanoSnippet,
      "2026-11-24"
    );

    expect(parsed.name).toBe("Stramilano Half Marathon");
    expect(parsed.sessions).toHaveLength(7);

    const fartlek = parsed.sessions[0]!;
    expect(fartlek.date).toBe("2026-11-24");
    expect(fartlek.weekNumber).toBe(2);
    expect(fartlek.sessionType).toBe("INTERVALS");
    expect(fartlek.targetDistanceKm).toBe(7.5);
    expect(fartlek.blocks.some((b) => b.phase === "INTERVAL" && b.repeat === 6)).toBe(true);

    const prog = parsed.sessions[1]!;
    expect(prog.date).toBe("2026-11-28");
    expect(prog.targetDistanceKm).toBe(10.5);
    expect(prog.blocks).toHaveLength(2);
    expect(prog.blocks[1]!.distanceKm).toBe(2.5);

    const elastico = parsed.sessions[2]!;
    expect(elastico.blocks.find((b) => b.phase === "INTERVAL")?.durationMin).toBe(1.5);

    const janLong = parsed.sessions[3]!;
    expect(janLong.date).toBe("2027-01-02"); // rolls Dec -> Jan into 2027
    expect(janLong.weekNumber).toBe(7);
    expect(janLong.sessionType).toBe("LONG_RUN");

    const medioVariato = parsed.sessions[4]!;
    expect(medioVariato.blocks.find((b) => b.phase === "INTERVAL")?.repeat).toBe(3);

    const spec3k = parsed.sessions[5]!;
    expect(spec3k.date).toBe("2027-02-16");
    expect(spec3k.blocks.find((b) => b.phase === "INTERVAL")?.targetPaceMinKm).toBe("5:38/km");

    const race = parsed.sessions[6]!;
    expect(race.date).toBe("2027-03-27");
    expect(race.sessionType).toBe("QUALITY_RUN");
    expect(race.targetDistanceKm).toBe(21.1);
    expect(race.blocks).toHaveLength(3);
  });
});
