import {
  formatSecondsToPace,
  parsePaceToSeconds,
} from "@/lib/training-plan/pace";
import type {
  AdaptedSessionSummary,
  HealthConnectPlannedBlock,
  HealthConnectPlannedStep,
  PlannedSessionType,
  TrainingPlanSessionRow,
  WatchHrZone,
  WatchStructuredWorkout,
  WorkoutBlock,
  WorkoutBlockPhase,
} from "@/types/lifeos";

const HR_ZONES: Record<"Z2" | "Z2_Z3" | "Z3_Z4" | "Z4", WatchHrZone> = {
  Z2: { zone: 2, label: "Zona 2 • Aerobico Facile", minBpm: 130, maxBpm: 145 },
  Z2_Z3: { zone: 3, label: "Zona 2-3 • Fondo / Lungo", minBpm: 138, maxBpm: 154 },
  Z3_Z4: { zone: 4, label: "Zona 3-4 • Tempo / Soglia", minBpm: 152, maxBpm: 166 },
  Z4: { zone: 4, label: "Zona 4 • Ripetute VO2", minBpm: 162, maxBpm: 176 },
};

const WATCH_MODE_LABEL: Record<PlannedSessionType, string> = {
  INTERVALS: "Corsa • Allenamento a Intervalli",
  TEMPO: "Corsa • Obiettivo Passo / Soglia",
  QUALITY_RUN: "Corsa • Passo Gara Strutturato",
  LONG_RUN: "Corsa • Obiettivo Distanza / Lungo",
  EASY_RUN: "Corsa • Aerobica Libera / Zona 2",
  RECOVERY: "Corsa • Recupero Zona 2",
  REST: "Riposo",
};

/**
 * Converts pace (seconds per km) to speed (meters per second), rounded to 2 decimals.
 */
export function paceSecToSpeedMps(paceSecPerKm: number): number {
  const safeSec = Math.max(120, paceSecPerKm);
  return Number((1000 / safeSec).toFixed(2));
}

/**
 * Maps session type and optional block phase to target Pixel Watch 4 / Fitbit HR zone.
 */
export function getHrZoneForSessionType(
  sessionType: PlannedSessionType,
  phase?: WorkoutBlockPhase
): WatchHrZone {
  if (phase === "WARMUP" || phase === "COOLDOWN" || phase === "RECOVERY") {
    return HR_ZONES.Z2;
  }
  if (phase === "INTERVAL") {
    return HR_ZONES.Z4;
  }
  if (phase === "MAIN") {
    if (sessionType === "INTERVALS") return HR_ZONES.Z4;
    if (sessionType === "TEMPO" || sessionType === "QUALITY_RUN") {
      return HR_ZONES.Z3_Z4;
    }
    if (sessionType === "LONG_RUN") return HR_ZONES.Z2_Z3;
    return HR_ZONES.Z2;
  }

  switch (sessionType) {
    case "INTERVALS":
      return HR_ZONES.Z4;
    case "TEMPO":
    case "QUALITY_RUN":
      return HR_ZONES.Z3_Z4;
    case "LONG_RUN":
      return HR_ZONES.Z2_Z3;
    case "EASY_RUN":
    case "RECOVERY":
    case "REST":
      return HR_ZONES.Z2;
  }
}

function buildStepFromBlock(
  block: WorkoutBlock,
  sessionType: PlannedSessionType,
  fallbackPace: string,
  paceAlertBandSec: number
): HealthConnectPlannedStep {
  const paceSec =
    parsePaceToSeconds(block.targetPaceMinKm) ??
    parsePaceToSeconds(fallbackPace);

  const speedTargetMps =
    paceSec !== null
      ? {
          // Slower pace = lower speed (min); faster pace = higher speed (max)
          min: paceSecToSpeedMps(paceSec + paceAlertBandSec),
          max: paceSecToSpeedMps(Math.max(120, paceSec - paceAlertBandSec)),
        }
      : null;

  const paceRangeMinKm =
    paceSec !== null
      ? `${formatSecondsToPace(Math.max(120, paceSec - paceAlertBandSec)).replace("/km", "")}–${formatSecondsToPace(paceSec + paceAlertBandSec)}`
      : null;

  const completionGoal: HealthConnectPlannedStep["completionGoal"] =
    block.distanceKm && block.distanceKm > 0
      ? {
          type: "DISTANCE_METERS",
          value: Math.round(block.distanceKm * 1000),
        }
      : {
          type: "DURATION_SECONDS",
          value: Math.max(60, Math.round((block.durationMin ?? 10) * 60)),
        };

  return {
    phase: block.phase,
    title: block.label,
    completionGoal,
    speedTargetMps,
    paceRangeMinKm,
    hrZone: getHrZoneForSessionType(sessionType, block.phase),
  };
}

/**
 * Transforms a LifeOS training plan session (with optional adaptive override)
 * into a structured Pixel Watch 4 / Android Health Connect `PlannedExerciseSessionRecord` payload.
 */
export function buildWatchStructuredWorkout(
  session: TrainingPlanSessionRow,
  adaptedOverride?: AdaptedSessionSummary | null
): WatchStructuredWorkout {
  const sessionType = adaptedOverride
    ? adaptedOverride.sessionType
    : session.session_type;
  const title = adaptedOverride ? adaptedOverride.adaptedTitle : session.title;
  const targetDistanceKm = adaptedOverride
    ? adaptedOverride.targetDistanceKm
    : Number(session.target_distance_km);
  const targetDurationMin = adaptedOverride
    ? adaptedOverride.targetDurationMin
    : Number(session.target_duration_min);
  const targetPaceMinKm = adaptedOverride
    ? adaptedOverride.targetPaceMinKm
    : session.target_pace_min_km;
  const rawBlocks = adaptedOverride ? adaptedOverride.blocks : session.blocks;
  const isAdapted = adaptedOverride
    ? adaptedOverride.wasAdapted
    : session.status === "ADAPTED" || Boolean(session.adaptation_note);
  const adaptationReason = adaptedOverride
    ? adaptedOverride.adaptationReason
    : session.adaptation_note;

  const paceAlertBandSec =
    sessionType === "INTERVALS" || sessionType === "TEMPO" ? 5 : 8;
  const primaryHrZone = getHrZoneForSessionType(sessionType);

  const effectiveBlocks: WorkoutBlock[] =
    rawBlocks.length > 0
      ? rawBlocks
      : sessionType === "REST"
        ? []
        : [
            {
              label: title,
              phase: "MAIN",
              distanceKm: targetDistanceKm > 0 ? targetDistanceKm : undefined,
              durationMin:
                targetDistanceKm <= 0 && targetDurationMin > 0
                  ? targetDurationMin
                  : undefined,
              targetPaceMinKm:
                targetPaceMinKm !== "-" ? targetPaceMinKm : undefined,
            },
          ];

  const plannedBlocks: HealthConnectPlannedBlock[] = [];
  for (let i = 0; i < effectiveBlocks.length; i += 1) {
    const current = effectiveBlocks[i];
    if (!current) continue;

    if (current.phase === "INTERVAL" && (current.repeat ?? 1) > 1) {
      const steps: HealthConnectPlannedStep[] = [
        buildStepFromBlock(current, sessionType, targetPaceMinKm, paceAlertBandSec),
      ];
      const next = effectiveBlocks[i + 1];
      if (next && next.phase === "RECOVERY") {
        steps.push(
          buildStepFromBlock(next, sessionType, targetPaceMinKm, paceAlertBandSec)
        );
        i += 1;
      }
      plannedBlocks.push({
        title: `${current.repeat}x ${current.label}`,
        repetitions: current.repeat ?? 1,
        steps,
      });
      continue;
    }

    plannedBlocks.push({
      title: current.label,
      repetitions: Math.max(1, current.repeat ?? 1),
      steps: [
        buildStepFromBlock(
          current,
          sessionType,
          targetPaceMinKm,
          paceAlertBandSec
        ),
      ],
    });
  }

  const includeWarmupCooldown = effectiveBlocks.some(
    (b) => b.phase === "WARMUP" || b.phase === "COOLDOWN"
  );
  const autoLapKm = sessionType === "INTERVALS" ? 0.4 : 1;

  const summaryNotes = [
    `Tipo: ${WATCH_MODE_LABEL[sessionType]}`,
    targetPaceMinKm !== "-" ? `Passo target: ${targetPaceMinKm}` : null,
    `Zona FC: ${primaryHrZone.label} (${primaryHrZone.minBpm}-${primaryHrZone.maxBpm} bpm)`,
    adaptationReason ? `Adattamento LifeOS: ${adaptationReason}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join(" | ");

  return {
    sessionId: session.id,
    date: session.date,
    title,
    sessionType,
    watchModeLabel: WATCH_MODE_LABEL[sessionType],
    isAdapted,
    adaptationReason: adaptationReason ?? null,
    targetDistanceKm,
    targetDurationMin,
    targetPaceMinKm,
    primaryHrZone,
    watchSettings: {
      autoLapKm,
      paceAlertBandSec,
      includeWarmupCooldown,
    },
    blocks: plannedBlocks,
    healthConnectRecord: {
      recordType: "PlannedExerciseSessionRecord",
      exerciseType: "RUNNING",
      title,
      notes: summaryNotes,
      startDate: session.date,
      blocks: plannedBlocks,
    },
  };
}

function escapeXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function mapPhaseToTcxIntensity(phase: WorkoutBlockPhase): string {
  switch (phase) {
    case "WARMUP":
      return "Warmup";
    case "COOLDOWN":
      return "Cooldown";
    case "RECOVERY":
      return "Resting";
    case "MAIN":
    case "INTERVAL":
      return "Active";
  }
}

function renderTcxStep(
  step: HealthConnectPlannedStep,
  stepId: number
): string {
  const durationXml =
    step.completionGoal.type === "DISTANCE_METERS"
      ? `<Duration xsi:type="Distance_t"><Meters>${step.completionGoal.value}</Meters></Duration>`
      : `<Duration xsi:type="Time_t"><Seconds>${step.completionGoal.value}</Seconds></Duration>`;

  const targetXml = `<Target xsi:type="HeartRate_t"><HeartRateZone xsi:type="CustomHeartRateZone_t"><Low><Value>${step.hrZone.minBpm}</Value></Low><High><Value>${step.hrZone.maxBpm}</Value></High></HeartRateZone></Target>`;

  return [
    `      <Step xsi:type="Step_t">`,
    `        <StepId>${stepId}</StepId>`,
    `        <Name>${escapeXml(step.title)}</Name>`,
    `        ${durationXml}`,
    `        <Intensity>${mapPhaseToTcxIntensity(step.phase)}</Intensity>`,
    `        ${targetXml}`,
    `      </Step>`,
  ].join("\n");
}

/**
 * Generates standard Garmin/Fitbit-compatible TCX XML workout file for direct
 * import/archival alongside Pixel Watch 4 structured steps & HR targets.
 */
export function buildTcxWorkoutXml(workout: WatchStructuredWorkout): string {
  let stepCounter = 1;
  const bodyNodes: string[] = [];

  for (const block of workout.blocks) {
    if (block.repetitions > 1) {
      const repeatId = stepCounter;
      stepCounter += 1;
      const childrenXml = block.steps
        .map((step) => {
          const id = stepCounter;
          stepCounter += 1;
          return renderTcxStep(step, id);
        })
        .join("\n");

      bodyNodes.push(
        [
          `      <Step xsi:type="Repeat_t">`,
          `        <StepId>${repeatId}</StepId>`,
          `        <Repetitions>${block.repetitions}</Repetitions>`,
          childrenXml
            .split("\n")
            .map((line) => `  ${line}`)
            .join("\n"),
          `      </Step>`,
        ].join("\n")
      );
      continue;
    }

    for (const step of block.steps) {
      bodyNodes.push(renderTcxStep(step, stepCounter));
      stepCounter += 1;
    }
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`,
    `  <Workouts>`,
    `    <Workout Sport="Running">`,
    `      <Name>${escapeXml(workout.title)}</Name>`,
    ...bodyNodes,
    `      <Notes>${escapeXml(workout.healthConnectRecord.notes)}</Notes>`,
    `    </Workout>`,
    `  </Workouts>`,
    `</TrainingCenterDatabase>`,
  ].join("\n");
}
