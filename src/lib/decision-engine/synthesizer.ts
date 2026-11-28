import OpenAI from "openai";
import { DailyPlanOutputSchema } from "@/lib/schemas/lifeos.schema";
import { formatTimeHHMM } from "@/lib/time";
import type {
  DailyPlanOutput,
  DecisionSource,
  DecisionStateVector,
  ProposedCalendarEvent,
  RunAction,
  VerdictColor,
} from "@/types/lifeos";

const DEFAULT_DECISION_MODEL = "perplexity/decider-v1.3:free";
const DEFAULT_OPENROUTER_FALLBACK_MODEL = "google/gemma-4-31b-it:free";
const EXTRA_LIVE_FREE_MODELS = [
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
];

function createOpenRouterClient(): OpenAI | null {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return null;
  }

  return new OpenAI({
    baseURL: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
    apiKey,
    defaultHeaders: {
      "HTTP-Referer":
        process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
      "X-Title": "LifeOS",
    },
  });
}

/**
 * Strips reasoning <think> blocks, markdown code fences, and surrounding text,
 * returning the trimmed outer JSON object string.
 */
export function cleanModelJsonResponse(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const withoutFences = withoutThink
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const firstBrace = withoutFences.indexOf("{");
  const lastBrace = withoutFences.lastIndexOf("}");

  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return withoutFences.slice(firstBrace, lastBrace + 1).trim();
  }

  return withoutFences;
}

/**
 * Enforces deterministic physiological and calendar slot guardrails on any
 * LLM-produced DailyPlanOutput so maxAllowedIntensity and candidateSlots
 * constraints can never be violated.
 */
export function enforceDecisionGuardrails(
  plan: DailyPlanOutput,
  state: DecisionStateVector
): DailyPlanOutput {
  let action: RunAction = plan.runDecision.action;
  let verdictColor: VerdictColor = plan.verdictColor;
  let targetDistanceKm = plan.runDecision.targetDistanceKm;
  let targetDurationMin = plan.runDecision.targetDurationMin;
  let targetPaceMinKm = plan.runDecision.targetPaceMinKm;
  let title = plan.runDecision.title;

  if (state.maxAllowedIntensity === "REST_OR_RECOVERY") {
    if (action !== "REST" && action !== "ACTIVE_RECOVERY") {
      action = "REST";
    }
    verdictColor = "RED";
    targetDistanceKm = 0;
    if (action === "REST") {
      targetDurationMin = 0;
      targetPaceMinKm = "-";
      title = "Riposo e Recupero";
    } else {
      targetDurationMin = Math.min(Math.max(targetDurationMin, 20), 35);
      targetPaceMinKm = "-";
    }
  } else if (state.maxAllowedIntensity === "EASY_RUN") {
    if (action === "QUALITY_RUN") {
      action = "EASY_RUN";
      verdictColor = "YELLOW";
      targetDistanceKm = Math.min(targetDistanceKm, 8);
      targetDurationMin = Math.min(Math.max(targetDurationMin, 35), 55);
      targetPaceMinKm = "5:45/km";
      title = "Corsa Facile Aerobica (ridimensionata da guardrail)";
    }
  }

  let recommendedSlot = plan.runDecision.recommendedSlot;
  if (action === "REST") {
    recommendedSlot = null;
  } else if (state.candidateSlots.length === 0) {
    action = "REST";
    verdictColor = "RED";
    targetDistanceKm = 0;
    targetDurationMin = 0;
    targetPaceMinKm = "-";
    recommendedSlot = null;
  } else {
    const matchesCandidate =
      recommendedSlot !== null &&
      state.candidateSlots.some(
        (slot) =>
          slot.startIso === recommendedSlot!.startIso &&
          slot.endIso === recommendedSlot!.endIso
      );

    if (!matchesCandidate) {
      const bestSlot = state.candidateSlots[0]!;
      recommendedSlot = {
        startIso: bestSlot.startIso,
        endIso: bestSlot.endIso,
      };
    }
  }

  const proposedCalendarEvents: ProposedCalendarEvent[] = [];
  for (const event of plan.proposedCalendarEvents) {
    if (event.category === "RUN" || event.category === "RECOVERY") {
      if (action === "REST" && event.category === "RUN") {
        continue;
      }
      if (recommendedSlot !== null) {
        const enforcedCategory: ProposedCalendarEvent["category"] =
          action === "ACTIVE_RECOVERY" || action === "REST"
            ? "RECOVERY"
            : "RUN";
        proposedCalendarEvents.push({
          ...event,
          category: enforcedCategory,
          startIso: recommendedSlot.startIso,
          endIso: recommendedSlot.endIso,
        });
      }
    } else {
      proposedCalendarEvents.push(event);
    }
  }

  if (action !== "REST" && recommendedSlot !== null) {
    const hasRunOrRecoveryEvent = proposedCalendarEvents.some(
      (event) => event.category === "RUN" || event.category === "RECOVERY"
    );
    if (!hasRunOrRecoveryEvent) {
      const category: ProposedCalendarEvent["category"] =
        action === "ACTIVE_RECOVERY" ? "RECOVERY" : "RUN";
      proposedCalendarEvents.unshift({
        title: title.startsWith("[LifeOS]") ? title : `[LifeOS] ${title}`,
        description: `${plan.runDecision.rationale} (Target: ${targetDistanceKm} km @ ${targetPaceMinKm})`,
        startIso: recommendedSlot.startIso,
        endIso: recommendedSlot.endIso,
        category,
      });
    }
  }

  return DailyPlanOutputSchema.parse({
    verdictColor,
    runDecision: {
      ...plan.runDecision,
      action,
      title,
      targetDistanceKm,
      targetDurationMin,
      targetPaceMinKm,
      recommendedSlot,
    },
    nutritionPlan: plan.nutritionPlan,
    proposedCalendarEvents: proposedCalendarEvents.slice(0, 6),
  });
}

/**
 * Builds a complete, schema-valid Italian DailyPlanOutput deterministically
 * when the LLM is unconfigured, rate-limited, or fails validation.
 */
export function buildDeterministicFallbackPlan(
  state: DecisionStateVector
): DailyPlanOutput {
  const bestSlot = state.candidateSlots[0] ?? null;
  const { nutritionBalance, weatherSummary, digestiveLockUntil } = state;

  const preRunFueling = digestiveLockUntil
    ? `Digestione attiva fino alle ${formatTimeHHMM(digestiveLockUntil)}. Prima dell'uscita assumi solo acqua ed eventualmente 20-25 g di carboidrati rapidi 20 minuti prima della partenza.`
    : "Se corri lontano dai pasti, assumi uno spuntino leggero da 25-35 g di carboidrati semplici 45 minuti prima della corsa e idratati con 300 ml d'acqua.";

  const nextMealAdvice = `Target residuo giornaliero: ${nutritionBalance.remainingCarbsG} g carboidrati, ${nutritionBalance.remainingProteinG} g proteine e ${nutritionBalance.remainingFatG} g grassi (${nutritionBalance.remainingCaloriesKcal} kcal). Privilegia carboidrati complessi e proteine magre nel prossimo pasto.`;

  if (state.maxAllowedIntensity === "REST_OR_RECOVERY" || bestSlot === null) {
    const noSlotsReason =
      bestSlot === null && state.maxAllowedIntensity !== "REST_OR_RECOVERY"
        ? "Nessuna finestra libera di almeno 75 minuti disponibile oggi in agenda."
        : `Readiness ${state.readinessScore}/100 e ACWR ${state.acwr} richiedono scarico per proteggere la preparazione alla mezza maratona sub-2h.`;

    return DailyPlanOutputSchema.parse({
      verdictColor: "RED",
      runDecision: {
        action: "REST",
        title: "Riposo e Recupero Muscolare",
        targetDistanceKm: 0,
        targetDurationMin: 0,
        targetPaceMinKm: "-",
        recommendedSlot: null,
        rationale: `${noSlotsReason} Priorità a sonno, idratazione (${nutritionBalance.waterMl} ml registrati) e recupero attivo leggero.`,
      },
      nutritionPlan: {
        adjustedCaloriesKcal: Math.round(nutritionBalance.targetCaloriesKcal),
        remainingCarbsG: nutritionBalance.remainingCarbsG,
        remainingProteinG: nutritionBalance.remainingProteinG,
        remainingFatG: nutritionBalance.remainingFatG,
        preRunFueling:
          "Nessuna corsa prevista oggi: mantieni un'idratazione costante lungo tutta la giornata.",
        nextMealAdvice,
      },
      proposedCalendarEvents: [],
    });
  }

  const slotWindowLabel = `${formatTimeHHMM(bestSlot.startIso)}–${formatTimeHHMM(bestSlot.endIso)}`;
  const weatherNote = `${bestSlot.weatherLabel}, ${bestSlot.temperatureC}°C, pioggia ${bestSlot.precipitationProbability}%`;
  const adapted = state.adaptedSession;
  const blocksDescription =
    adapted && adapted.blocks.length > 0
      ? " | Blocchi: " +
        adapted.blocks
          .map(
            (b) =>
              `${b.repeat && b.repeat > 1 ? `${b.repeat}x ` : ""}${b.label}${b.targetPaceMinKm ? ` @ ${b.targetPaceMinKm}` : ""}`
          )
          .join(" → ")
      : "";

  if (adapted && adapted.sessionType === "REST") {
    return DailyPlanOutputSchema.parse({
      verdictColor: "RED",
      runDecision: {
        action: "REST",
        title: adapted.adaptedTitle,
        targetDistanceKm: 0,
        targetDurationMin: 0,
        targetPaceMinKm: "-",
        recommendedSlot: null,
        rationale: adapted.adaptationReason,
      },
      nutritionPlan: {
        adjustedCaloriesKcal: Math.round(nutritionBalance.targetCaloriesKcal),
        remainingCarbsG: nutritionBalance.remainingCarbsG,
        remainingProteinG: nutritionBalance.remainingProteinG,
        remainingFatG: nutritionBalance.remainingFatG,
        preRunFueling:
          "Nessuna corsa prevista oggi: mantieni idratazione costante.",
        nextMealAdvice,
      },
      proposedCalendarEvents: [],
    });
  }

  if (state.maxAllowedIntensity === "QUALITY_RUN") {
    const distKm = adapted ? adapted.targetDistanceKm : 12;
    const durMin = adapted ? adapted.targetDurationMin : 65;
    const pace = adapted ? adapted.targetPaceMinKm : "5:25/km";
    const runTitle = adapted
      ? adapted.adaptedTitle
      : "Qualità Mezza Maratona: 12 km Passo Gara";
    const eventTitle = `[LifeOS] ${runTitle}`;
    return DailyPlanOutputSchema.parse({
      verdictColor: "GREEN",
      runDecision: {
        action: "QUALITY_RUN",
        title: runTitle,
        targetDistanceKm: distKm,
        targetDurationMin: durMin,
        targetPaceMinKm: pace,
        recommendedSlot: {
          startIso: bestSlot.startIso,
          endIso: bestSlot.endIso,
        },
        rationale: adapted
          ? `${adapted.adaptationReason} Finestra ideale ${slotWindowLabel} (${weatherNote}).`
          : `Readiness ottimale (${state.readinessScore}/100) con ACWR in zona sicura (${state.acwr}). Finestra ideale ${slotWindowLabel} (${weatherNote}) per lavorare sul ritmo gara sub-2h (~5:25/km).`,
      },
      nutritionPlan: {
        adjustedCaloriesKcal: Math.round(nutritionBalance.targetCaloriesKcal),
        remainingCarbsG: nutritionBalance.remainingCarbsG,
        remainingProteinG: nutritionBalance.remainingProteinG,
        remainingFatG: nutritionBalance.remainingFatG,
        preRunFueling,
        nextMealAdvice,
      },
      proposedCalendarEvents: [
        {
          title: eventTitle,
          description: `${distKm} km @ ${pace}${blocksDescription}. Meteo: ${weatherSummary.summaryLabel}, ${bestSlot.temperatureC}°C.`,
          startIso: bestSlot.startIso,
          endIso: bestSlot.endIso,
          category: "RUN",
        },
      ],
    });
  }

  const easyDist = adapted ? adapted.targetDistanceKm : 8;
  const easyDur = adapted ? adapted.targetDurationMin : 46;
  const easyPace = adapted ? adapted.targetPaceMinKm : "5:45/km";
  const easyRunTitle = adapted
    ? adapted.adaptedTitle
    : "Corsa Facile Aerobica 8 km";
  const easyTitle = `[LifeOS] ${easyRunTitle}`;
  return DailyPlanOutputSchema.parse({
    verdictColor: "YELLOW",
    runDecision: {
      action: "EASY_RUN",
      title: easyRunTitle,
      targetDistanceKm: easyDist,
      targetDurationMin: easyDur,
      targetPaceMinKm: easyPace,
      recommendedSlot: {
        startIso: bestSlot.startIso,
        endIso: bestSlot.endIso,
      },
      rationale: adapted
        ? `${adapted.adaptationReason} Slot migliore ${slotWindowLabel} (${weatherNote}).`
        : `Readiness ${state.readinessScore}/100 e ACWR ${state.acwr} consigliano uno stimolo aerobico controllato senza accumulare fatica eccessiva. Slot migliore ${slotWindowLabel} (${weatherNote}).`,
    },
    nutritionPlan: {
      adjustedCaloriesKcal: Math.round(nutritionBalance.targetCaloriesKcal),
      remainingCarbsG: nutritionBalance.remainingCarbsG,
      remainingProteinG: nutritionBalance.remainingProteinG,
      remainingFatG: nutritionBalance.remainingFatG,
      preRunFueling,
      nextMealAdvice,
    },
    proposedCalendarEvents: [
      {
        title: easyTitle,
        description: `${easyDist} km @ ${easyPace}${blocksDescription}. Meteo: ${weatherSummary.summaryLabel}, ${bestSlot.temperatureC}°C.`,
        startIso: bestSlot.startIso,
        endIso: bestSlot.endIso,
        category: "RUN",
      },
    ],
  });
}

function buildSystemPrompt(): string {
  return [
    "Sei il coach AI di LifeOS per un runner che prepara una mezza maratona sub-2h (passo obiettivo ~5:25/km).",
    "Rispondi ESCLUSIVAMENTE con un oggetto JSON valido conforme allo schema richiesto, senza testo extra o blocchi <think>.",
    "Scrivi tutti i testi descrittivi (title, rationale, preRunFueling, nextMealAdvice, description) in italiano chiaro e conciso.",
    "Regole rigide:",
    "1. Non superare MAI state.maxAllowedIntensity: se è REST_OR_RECOVERY usa action REST o ACTIVE_RECOVERY e verdictColor RED con targetDistanceKm 0; se è EASY_RUN non usare QUALITY_RUN; se è QUALITY_RUN puoi scegliere QUALITY_RUN (GREEN) o EASY_RUN (YELLOW).",
    "2. Se action non è REST, recommendedSlot DEVE corrispondere esattamente a uno degli oggetti { startIso, endIso } presenti in state.candidateSlots.",
    "3. Se state.candidateSlots è vuoto, imposta action='REST', verdictColor='RED', targetDistanceKm=0, targetDurationMin=0, recommendedSlot=null.",
    "4. Rispetta i macro residui di state.nutritionBalance e il blocco digestivo state.digestiveLockUntil.",
    "5. Se state.adaptedSession è presente, rispetta la seduta adattata del piano Gemini (distanza, passo target e blocchi) spiegando nella rationale eventuale adattamento rispetto al piano originale.",
    "6. Ogni evento RUN o RECOVERY in proposedCalendarEvents deve avere startIso/endIso uguali a recommendedSlot (e nessun evento RUN se action='REST'). Max 6 eventi.",
  ].join("\n");
}

function buildUserPrompt(state: DecisionStateVector): string {
  const schemaExample = {
    verdictColor: "GREEN | YELLOW | RED",
    runDecision: {
      action: "QUALITY_RUN | EASY_RUN | ACTIVE_RECOVERY | REST",
      title: "string",
      targetDistanceKm: 12,
      targetDurationMin: 65,
      targetPaceMinKm: "5:25/km",
      recommendedSlot: {
        startIso: "ISO-8601 con offset",
        endIso: "ISO-8601 con offset",
      },
      rationale: "string",
    },
    nutritionPlan: {
      adjustedCaloriesKcal: 2600,
      remainingCarbsG: 180,
      remainingProteinG: 90,
      remainingFatG: 40,
      preRunFueling: "string",
      nextMealAdvice: "string",
    },
    proposedCalendarEvents: [
      {
        title: "[LifeOS] Corsa ...",
        description: "string",
        startIso: "ISO-8601 con offset",
        endIso: "ISO-8601 con offset",
        category: "RUN | MEAL | RECOVERY",
      },
    ],
  };

  return [
    "Genera il piano giornaliero in JSON valido a partire da questo DecisionStateVector:",
    JSON.stringify(state),
    "Struttura JSON esatta richiesta:",
    JSON.stringify(schemaExample),
  ].join("\n\n");
}

function parseAndValidatePlan(raw: string):
  | { ok: true; plan: DailyPlanOutput }
  | { ok: false; errorMessage: string } {
  const cleaned = cleanModelJsonResponse(raw);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid JSON syntax";
    return { ok: false, errorMessage: `JSON parse error: ${msg}` };
  }

  const zodResult = DailyPlanOutputSchema.safeParse(parsedJson);
  if (!zodResult.success) {
    return {
      ok: false,
      errorMessage: JSON.stringify(zodResult.error.flatten()),
    };
  }

  return { ok: true, plan: zodResult.data };
}

/**
 * Synthesizes a daily training and nutrition plan via OpenRouter (Perplexity Decider V1.3),
 * performing up to 1 automatic validation retry, applying deterministic guardrails,
 * and falling back cleanly to buildDeterministicFallbackPlan on missing key, 429, or errors.
 */
export async function synthesizeDailyPlan(
  state: DecisionStateVector,
  options?: { client?: OpenAI; model?: string; fallbackModel?: string }
): Promise<{
  plan: DailyPlanOutput;
  source: DecisionSource;
  modelUsed: string;
}> {
  const primaryModel =
    options?.model || process.env.DECISION_MODEL || DEFAULT_DECISION_MODEL;
  const fallbackModel =
    options?.fallbackModel ??
    (options?.client
      ? undefined
      : process.env.OPENROUTER_FALLBACK_MODEL ||
        DEFAULT_OPENROUTER_FALLBACK_MODEL);

  const client = options?.client ?? createOpenRouterClient();

  if (!client) {
    return {
      plan: buildDeterministicFallbackPlan(state),
      source: "deterministic-fallback",
      modelUsed: "deterministic-fallback",
    };
  }

  const candidateModels = Array.from(
    new Set([
      primaryModel,
      ...(fallbackModel ? [fallbackModel] : []),
      ...(options?.client ? [] : EXTRA_LIVE_FREE_MODELS),
    ])
  );

  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt(state);

  for (const model of candidateModels) {
    try {
      const firstResponse = await client.chat.completions.create({
        model,
        temperature: 0.1,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      });

      const firstRaw = firstResponse.choices[0]?.message?.content ?? "";
      const firstParsed = parseAndValidatePlan(firstRaw);

      if (firstParsed.ok) {
        return {
          plan: enforceDecisionGuardrails(firstParsed.plan, state),
          source: "perplexity-decider-v1.3",
          modelUsed: model,
        };
      }

      // Automatic single retry with exact parse/Zod error feedback
      const retryResponse = await client.chat.completions.create({
        model,
        temperature: 0.1,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
          { role: "assistant", content: firstRaw },
          {
            role: "user",
            content: `La tua risposta non è valida. Errore: ${firstParsed.errorMessage}. Restituisci SOLO JSON valido conforme allo schema.`,
          },
        ],
      });

      const secondRaw = retryResponse.choices[0]?.message?.content ?? "";
      const secondParsed = parseAndValidatePlan(secondRaw);

      if (secondParsed.ok) {
        return {
          plan: enforceDecisionGuardrails(secondParsed.plan, state),
          source: "perplexity-decider-v1.3",
          modelUsed: model,
        };
      }
    } catch {
      // Try next OpenRouter model in candidateModels before deterministic fallback
      continue;
    }
  }

  return {
    plan: buildDeterministicFallbackPlan(state),
    source: "deterministic-fallback",
    modelUsed: "deterministic-fallback",
  };
}
