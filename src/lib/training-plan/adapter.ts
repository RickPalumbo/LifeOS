import {
  formatSecondsToPace,
  parsePaceToSeconds,
} from "@/lib/training-plan/pace";
import type {
  AdaptedSessionSummary,
  MaxAllowedIntensity,
  TrainingPlanSessionRow,
  WorkoutBlock,
} from "@/types/lifeos";

const HIGH_INTENSITY_TYPES = new Set([
  "QUALITY_RUN",
  "TEMPO",
  "INTERVALS",
  "LONG_RUN",
]);

/**
 * Pure adaptive session transformer adjusting a planned Gemini session using
 * real Readiness, ACWR intensity guardrails, and recent Pixel Watch 4 pace delta.
 */
export function adaptPlannedSession(params: {
  session: TrainingPlanSessionRow;
  readinessScore: number;
  acwr: number;
  maxAllowedIntensity: MaxAllowedIntensity;
  recentAvgPaceDeltaSecPerKm: number | null;
}): AdaptedSessionSummary {
  const {
    session,
    readinessScore,
    acwr,
    maxAllowedIntensity,
    recentAvgPaceDeltaSecPerKm,
  } = params;

  const basePaceSec = parsePaceToSeconds(session.target_pace_min_km);

  if (session.session_type === "REST") {
    return {
      originalTitle: session.title,
      adaptedTitle: session.title,
      sessionType: "REST",
      targetDistanceKm: 0,
      targetDurationMin: 0,
      targetPaceMinKm: "-",
      blocks: [],
      wasAdapted: false,
      adaptationReason:
        "Giorno di riposo già previsto dal piano per consolidare il recupero.",
      recentAvgPaceDeltaSecPerKm,
    };
  }

  if (maxAllowedIntensity === "REST_OR_RECOVERY") {
    return {
      originalTitle: session.title,
      adaptedTitle: "Riposo / Recupero Attivo (seduta rinviata)",
      sessionType: "REST",
      targetDistanceKm: 0,
      targetDurationMin: 0,
      targetPaceMinKm: "-",
      blocks: [],
      wasAdapted: true,
      adaptationReason: `Seduta "${session.title}" convertita in riposo: Readiness ${readinessScore}/100 e ACWR ${acwr} superano i limiti di sicurezza.`,
      recentAvgPaceDeltaSecPerKm,
    };
  }

  if (
    maxAllowedIntensity === "EASY_RUN" &&
    HIGH_INTENSITY_TYPES.has(session.session_type)
  ) {
    const trimmedDistanceKm = Number(
      Math.min(8, Math.max(4, session.target_distance_km * 0.75)).toFixed(1)
    );
    const relaxedPaceSec =
      basePaceSec !== null ? Math.min(410, basePaceSec + 20) : 360;
    const relaxedPace = formatSecondsToPace(relaxedPaceSec);
    const durationMin = Math.round((trimmedDistanceKm * relaxedPaceSec) / 60);

    const blocks: WorkoutBlock[] = [
      {
        label: "Corsa facile aerobica (adattata per carico/sonno)",
        phase: "MAIN",
        distanceKm: trimmedDistanceKm,
        durationMin,
        targetPaceMinKm: relaxedPace,
      },
    ];

    return {
      originalTitle: session.title,
      adaptedTitle: `${session.title} → Corsa Facile ${trimmedDistanceKm} km`,
      sessionType: "EASY_RUN",
      targetDistanceKm: trimmedDistanceKm,
      targetDurationMin: durationMin,
      targetPaceMinKm: relaxedPace,
      blocks,
      wasAdapted: true,
      adaptationReason: `Readiness ${readinessScore}/100 e ACWR ${acwr} consigliano intensità aerobica: volume ridotto a ${trimmedDistanceKm} km e passo alleggerito a ${relaxedPace}.`,
      recentAvgPaceDeltaSecPerKm,
    };
  }

  // QUALITY_RUN allowed: tune pace based on real recent Pixel Watch 4 pace delta
  if (
    basePaceSec !== null &&
    recentAvgPaceDeltaSecPerKm !== null &&
    recentAvgPaceDeltaSecPerKm <= -8 &&
    readinessScore >= 82 &&
    acwr <= 1.15
  ) {
    const sharpenedPace = formatSecondsToPace(basePaceSec - 5);
    const updatedBlocks = session.blocks.map((block) =>
      block.phase === "MAIN" || block.phase === "INTERVAL"
        ? { ...block, targetPaceMinKm: sharpenedPace }
        : block
    );
    return {
      originalTitle: session.title,
      adaptedTitle: `${session.title} (passo ottimizzato)`,
      sessionType: session.session_type,
      targetDistanceKm: session.target_distance_km,
      targetDurationMin: session.target_duration_min,
      targetPaceMinKm: sharpenedPace,
      blocks: updatedBlocks,
      wasAdapted: true,
      adaptationReason: `Ultime uscite più veloci di ${Math.abs(recentAvgPaceDeltaSecPerKm)} s/km rispetto al piano con Readiness ${readinessScore}/100: passo target affinato a ${sharpenedPace}.`,
      recentAvgPaceDeltaSecPerKm,
    };
  }

  if (
    basePaceSec !== null &&
    recentAvgPaceDeltaSecPerKm !== null &&
    recentAvgPaceDeltaSecPerKm >= 10
  ) {
    const easedPace = formatSecondsToPace(basePaceSec + 8);
    const updatedBlocks = session.blocks.map((block) =>
      block.phase === "MAIN" || block.phase === "INTERVAL"
        ? { ...block, targetPaceMinKm: easedPace }
        : block
    );
    return {
      originalTitle: session.title,
      adaptedTitle: `${session.title} (passo calibrato)`,
      sessionType: session.session_type,
      targetDistanceKm: session.target_distance_km,
      targetDurationMin: session.target_duration_min,
      targetPaceMinKm: easedPace,
      blocks: updatedBlocks,
      wasAdapted: true,
      adaptationReason: `Passo reale recente più lento di ${recentAvgPaceDeltaSecPerKm} s/km rispetto al target: ritmo calibrato a ${easedPace} per completare la seduta in controllo.`,
      recentAvgPaceDeltaSecPerKm,
    };
  }

  return {
    originalTitle: session.title,
    adaptedTitle: session.title,
    sessionType: session.session_type,
    targetDistanceKm: session.target_distance_km,
    targetDurationMin: session.target_duration_min,
    targetPaceMinKm: session.target_pace_min_km,
    blocks: session.blocks,
    wasAdapted: false,
    adaptationReason:
      "Seduta del piano confermata: Readiness, ACWR e passo recente sono allineati al target.",
    recentAvgPaceDeltaSecPerKm,
  };
}
