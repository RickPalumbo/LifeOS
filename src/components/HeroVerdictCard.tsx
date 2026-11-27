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
    badge: string;
    dot: string;
    cardBorder: string;
    glow: string;
  }
> = {
  GREEN: {
    label: "VERDE",
    badge:
      "bg-emerald-500/15 text-emerald-300 border-emerald-500/40 ring-1 ring-emerald-500/20",
    dot: "bg-emerald-400",
    cardBorder: "border-emerald-500/30",
    glow: "from-emerald-500/12 via-emerald-500/5 to-transparent",
  },
  YELLOW: {
    label: "GIALLO",
    badge:
      "bg-amber-500/15 text-amber-300 border-amber-500/40 ring-1 ring-amber-500/20",
    dot: "bg-amber-400",
    cardBorder: "border-amber-500/30",
    glow: "from-amber-500/12 via-amber-500/5 to-transparent",
  },
  RED: {
    label: "ROSSO",
    badge:
      "bg-rose-500/15 text-rose-300 border-rose-500/40 ring-1 ring-rose-500/20",
    dot: "bg-rose-400",
    cardBorder: "border-rose-500/30",
    glow: "from-rose-500/12 via-rose-500/5 to-transparent",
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
    return <Sun className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />;
  }
  if (code <= 48) {
    return <Cloud className="h-4 w-4 shrink-0 text-zinc-300" aria-hidden="true" />;
  }
  return <CloudRain className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />;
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
      ? "text-rose-300"
      : acwr >= 0.8 && acwr <= 1.2
        ? "text-emerald-300"
        : "text-amber-300";

  const readinessColor =
    readinessScore >= 75
      ? "text-emerald-300"
      : readinessScore >= 50
        ? "text-amber-300"
        : "text-rose-300";

  return (
    <section
      aria-label="Verdetto di allenamento"
      className={`relative overflow-hidden rounded-2xl border bg-[#18181B] p-5 shadow-2xl shadow-black/50 ${theme.cardBorder}`}
    >
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b ${theme.glow}`}
      />

      <div className="relative space-y-4">
        {/* Top Row: Traffic-Light Verdict + Action Badge */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold tracking-wider uppercase ${theme.badge}`}
            >
              <span className={`h-2 w-2 rounded-full ${theme.dot}`} />
              {theme.label}
            </span>
            <span className="rounded-full border border-zinc-700/80 bg-zinc-900/90 px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wide text-zinc-300">
              {ACTION_LABELS[runDecision.action]}
            </span>
          </div>

          <div
            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-xs text-zinc-300"
            title={`${weatherSummary.locationName}: ${displayWeatherLabel}`}
          >
            <WeatherConditionIcon code={displayWeatherCode} />
            <span className="font-mono font-medium tabular-nums">
              {displayTemp}°C
            </span>
            <span className="text-zinc-600">·</span>
            <Droplets className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            <span className="font-mono tabular-nums text-zinc-300">
              {displayRainProb}%
            </span>
          </div>
        </div>

        {/* Title & Primary Metrics */}
        <div className="space-y-2">
          <h2 className="text-xl font-bold tracking-tight text-zinc-50 sm:text-2xl">
            {runDecision.title}
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {runDecision.targetDistanceKm > 0 || runDecision.targetDurationMin > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-zinc-100">
                <Flame className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                {runDecision.targetDistanceKm} km · {runDecision.targetDurationMin} min ·{" "}
                {formatPaceDisplay(runDecision.targetPaceMinKm)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-1.5 font-mono text-xs font-semibold text-zinc-300">
                0 km · Recupero Completo
              </span>
            )}

            {recommendedTimeRange && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-emerald-300">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                {recommendedTimeRange}
              </span>
            )}
          </div>
        </div>

        {/* Rationale */}
        <p className="text-sm leading-relaxed text-zinc-300">
          {runDecision.rationale}
        </p>

        {/* 3 KPI Pills */}
        <div className="grid grid-cols-3 gap-2 pt-1">
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 px-3 py-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <Activity className="h-3 w-3 text-zinc-400" aria-hidden="true" />
              <span>Readiness</span>
            </div>
            <div
              className={`mt-1 font-mono text-base font-bold tabular-nums sm:text-lg ${readinessColor}`}
            >
              {readinessScore}
              <span className="text-xs font-normal text-zinc-500">/100</span>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 px-3 py-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <Gauge className="h-3 w-3 text-zinc-400" aria-hidden="true" />
              <span>ACWR</span>
            </div>
            <div
              className={`mt-1 font-mono text-base font-bold tabular-nums sm:text-lg ${acwrColor}`}
            >
              {acwr.toFixed(2)}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 px-3 py-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <Clock className="h-3 w-3 text-zinc-400" aria-hidden="true" />
              <span className="truncate">Finestra libera</span>
            </div>
            <div className="mt-1 truncate font-mono text-xs font-bold tabular-nums text-zinc-100 sm:text-sm">
              {freeWindowValue}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
