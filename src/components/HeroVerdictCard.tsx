"use client";

import {
  Activity,
  Clock,
  Cloud,
  CloudRain,
  Droplets,
  Flame,
  Gauge,
  Sun,
} from "lucide-react";
import type {
  CandidateSlot,
  RunAction,
  RunDecision,
  VerdictColor,
  WeatherSummary,
} from "@/types/lifeos";
import { formatTimeHHMM } from "@/lib/time";

interface HeroVerdictCardProps {
  verdictColor: VerdictColor;
  runDecision: RunDecision;
  readinessScore: number;
  acwr: number;
  candidateSlots: CandidateSlot[];
  weatherSummary: WeatherSummary;
}

const VERDICT_STYLES: Record<
  VerdictColor,
  {
    label: string;
    cardBg: string;
    pillBg: string;
    dot: string;
  }
> = {
  GREEN: {
    label: "VERDE",
    cardBg: "bg-[#DCF2E2]",
    pillBg: "bg-white text-[#14532D]",
    dot: "bg-[#16A34A]",
  },
  YELLOW: {
    label: "GIALLO",
    cardBg: "bg-[#F7E5C8]",
    pillBg: "bg-white text-[#854D0E]",
    dot: "bg-[#D97706]",
  },
  RED: {
    label: "ROSSO",
    cardBg: "bg-[#F8DCDD]",
    pillBg: "bg-white text-[#9F1239]",
    dot: "bg-[#E11D48]",
  },
};

const ACTION_LABELS: Record<RunAction, string> = {
  QUALITY_RUN: "QUALITY RUN",
  EASY_RUN: "EASY RUN",
  ACTIVE_RECOVERY: "ACTIVE RECOVERY",
  REST: "REST DAY",
};

function formatPaceDisplay(pace: string): string {
  const trimmed = pace.trim();
  if (/^\d{1,2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}/km`;
  }
  return trimmed;
}

function WeatherConditionIcon({ code }: { code: number }) {
  if (code <= 1) {
    return <Sun className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />;
  }
  if (code <= 48) {
    return <Cloud className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />;
  }
  return <CloudRain className="h-4 w-4 shrink-0 text-sky-500" aria-hidden="true" />;
}

export function HeroVerdictCard({
  verdictColor,
  runDecision,
  readinessScore,
  acwr,
  candidateSlots,
  weatherSummary,
}: HeroVerdictCardProps) {
  const theme = VERDICT_STYLES[verdictColor];

  const matchedSlot = runDecision.recommendedSlot
    ? candidateSlots.find(
        (slot) => slot.startIso === runDecision.recommendedSlot?.startIso
      )
    : undefined;

  const fallbackHourly = weatherSummary.hourly[0];
  const displayTemp = Math.round(
    matchedSlot?.temperatureC ?? weatherSummary.currentTempC
  );
  const displayRainProb = Math.round(
    matchedSlot?.precipitationProbability ?? weatherSummary.maxRainProbability
  );
  const displayWeatherCode =
    matchedSlot?.weatherCode ?? fallbackHourly?.weatherCode ?? 2;
  const displayWeatherLabel =
    matchedSlot?.weatherLabel ?? weatherSummary.summaryLabel;

  const recommendedTimeRange = runDecision.recommendedSlot
    ? `${formatTimeHHMM(runDecision.recommendedSlot.startIso)} – ${formatTimeHHMM(runDecision.recommendedSlot.endIso)}`
    : null;

  const firstCandidateSlot = candidateSlots[0];
  const freeWindowValue =
    recommendedTimeRange ??
    (runDecision.action !== "REST" && firstCandidateSlot
      ? `${formatTimeHHMM(firstCandidateSlot.startIso)} – ${formatTimeHHMM(firstCandidateSlot.endIso)}`
      : "Riposo");

  const acwrColor =
    acwr > 1.35
      ? "text-[#BE123C]"
      : acwr >= 0.8 && acwr <= 1.2
        ? "text-[#15803D]"
        : "text-[#B45309]";

  const readinessColor =
    readinessScore >= 75
      ? "text-[#15803D]"
      : readinessScore >= 50
        ? "text-[#B45309]"
        : "text-[#BE123C]";

  return (
    <section
      aria-label="Verdetto di allenamento"
      className={`rounded-[28px] p-5 text-[#141414] shadow-[0_8px_28px_rgba(20,20,20,0.05)] sm:p-6 ${theme.cardBg}`}
    >
      <div className="space-y-4">
        {/* Top Row: Traffic-Light Verdict + Action Badge + Weather */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold tracking-wider uppercase shadow-xs ${theme.pillBg}`}
            >
              <span className={`h-2 w-2 rounded-full ${theme.dot}`} />
              {theme.label}
            </span>
            <span className="rounded-full bg-[#111111] px-3 py-1 font-mono text-[11px] font-bold tracking-wide text-white">
              {ACTION_LABELS[runDecision.action]}
            </span>
          </div>

          <div
            className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#141414] shadow-xs"
            title={`${weatherSummary.locationName}: ${displayWeatherLabel}`}
          >
            <WeatherConditionIcon code={displayWeatherCode} />
            <span className="font-mono tabular-nums">{displayTemp}°C</span>
            <span className="text-black/25">·</span>
            <Droplets className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
            <span className="font-mono tabular-nums text-[#33333A]">
              {displayRainProb}%
            </span>
          </div>
        </div>

        {/* Title & Primary Metrics */}
        <div className="space-y-2">
          <h2 className="text-xl font-bold tracking-tight text-[#141414] sm:text-2xl">
            {runDecision.title}
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {runDecision.targetDistanceKm > 0 || runDecision.targetDurationMin > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-1.5 font-mono text-xs font-bold tabular-nums text-[#141414] shadow-xs">
                <Flame className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                {runDecision.targetDistanceKm} km · {runDecision.targetDurationMin} min ·{" "}
                {formatPaceDisplay(runDecision.targetPaceMinKm)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-1.5 font-mono text-xs font-bold text-[#141414] shadow-xs">
                0 km · Recupero Completo
              </span>
            )}

            {recommendedTimeRange && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-3.5 py-1.5 font-mono text-xs font-bold tabular-nums text-white">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                {recommendedTimeRange}
              </span>
            )}
          </div>
        </div>

        {/* Rationale */}
        <p className="text-sm leading-relaxed text-[#2C2C32]">
          {runDecision.rationale}
        </p>

        {/* 3 White Inner KPI Pills */}
        <div className="grid grid-cols-3 gap-2.5 pt-1">
          <div className="rounded-[20px] bg-white px-3.5 py-3 shadow-xs">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-[#66666E]">
              <Activity className="h-3 w-3" aria-hidden="true" />
              <span>Readiness</span>
            </div>
            <div
              className={`mt-1 font-mono text-base font-bold tabular-nums sm:text-lg ${readinessColor}`}
            >
              {readinessScore}
              <span className="text-xs font-normal text-[#8E8E95]">/100</span>
            </div>
          </div>

          <div className="rounded-[20px] bg-white px-3.5 py-3 shadow-xs">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-[#66666E]">
              <Gauge className="h-3 w-3" aria-hidden="true" />
              <span>ACWR</span>
            </div>
            <div
              className={`mt-1 font-mono text-base font-bold tabular-nums sm:text-lg ${acwrColor}`}
            >
              {acwr.toFixed(2)}
            </div>
          </div>

          <div className="rounded-[20px] bg-white px-3.5 py-3 shadow-xs">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-[#66666E]">
              <Clock className="h-3 w-3" aria-hidden="true" />
              <span className="truncate">Finestra libera</span>
            </div>
            <div className="mt-1 truncate font-mono text-xs font-bold tabular-nums text-[#141414] sm:text-sm">
              {freeWindowValue}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
