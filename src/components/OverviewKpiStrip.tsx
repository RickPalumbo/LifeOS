"use client";

import { Droplet, Footprints, HeartPulse, Moon, Plus } from "lucide-react";
import type {
  BiometricsDailyRow,
  NutritionLogRow,
  WorkoutLogRow,
} from "@/types/lifeos";

interface OverviewKpiStripProps {
  date: string;
  todayBiometrics: BiometricsDailyRow | null;
  todayNutrition: NutritionLogRow | null;
  biometricsHistory: BiometricsDailyRow[];
  workoutsHistory: WorkoutLogRow[];
  isAddingWater: boolean;
  onQuickAddWater: (ml: number) => void;
}

function formatDurationHm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function OverviewKpiStrip({
  date,
  todayBiometrics,
  todayNutrition,
  biometricsHistory,
  workoutsHistory,
  isAddingWater,
  onQuickAddWater,
}: OverviewKpiStripProps) {
  const priorBio = biometricsHistory
    .filter((b) => b.date < date)
    .slice(-14);
  const avgSleep14d =
    priorBio.length > 0
      ? Math.round(
          priorBio.reduce((s, r) => s + r.sleep_total_min, 0) / priorBio.length
        )
      : null;

  const sleepDelta =
    todayBiometrics && avgSleep14d !== null
      ? todayBiometrics.sleep_total_min - avgSleep14d
      : null;

  const cutoff7d = shiftIsoDate(date, -6);
  const last7dWorkouts = workoutsHistory.filter(
    (w) => w.date >= cutoff7d && w.date <= date
  );
  const vol7dKm = last7dWorkouts.reduce((s, w) => s + w.distance_km, 0);
  const load7dAu = last7dWorkouts.reduce((s, w) => s + w.training_load_au, 0);

  return (
    <section
      aria-label="Panoramica metriche giornaliere"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      {/* 1. Sonno */}
      <div className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-4 shadow-lg shadow-black/30">
        <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="font-medium">Sonno Oggi</span>
          <Moon className="h-4 w-4 text-indigo-400" aria-hidden="true" />
        </div>
        <div className="mt-2 font-mono text-xl font-bold tabular-nums text-zinc-50">
          {todayBiometrics
            ? formatDurationHm(todayBiometrics.sleep_total_min)
            : "—"}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
          {todayBiometrics ? (
            <>
              <span className="font-mono tabular-nums text-zinc-300">
                Eff. {Math.round(todayBiometrics.sleep_efficiency)}%
              </span>
              {sleepDelta !== null && (
                <span
                  className={`font-mono tabular-nums ${
                    sleepDelta >= 0 ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  ({sleepDelta >= 0 ? `+${sleepDelta}` : sleepDelta} min vs 14g)
                </span>
              )}
            </>
          ) : (
            <span>Nessun dato</span>
          )}
        </div>
      </div>

      {/* 2. Cuore & Corpo */}
      <div className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-4 shadow-lg shadow-black/30">
        <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="font-medium">Cuore &amp; Peso</span>
          <HeartPulse className="h-4 w-4 text-rose-400" aria-hidden="true" />
        </div>
        <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
          <span className="text-xl font-bold text-zinc-50">
            {todayBiometrics ? `${todayBiometrics.resting_hr}` : "—"}
          </span>
          <span className="text-xs text-zinc-400">bpm RHR</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-zinc-400">
          <span>
            HRV{" "}
            <strong className="text-zinc-200">
              {todayBiometrics?.hrv_rmssd != null
                ? `${todayBiometrics.hrv_rmssd} ms`
                : "—"}
            </strong>
          </span>
          <span className="text-zinc-600">·</span>
          <span>
            <strong className="text-zinc-200">
              {todayBiometrics ? `${todayBiometrics.weight_kg} kg` : "—"}
            </strong>
          </span>
        </div>
      </div>

      {/* 3. Volume 7 Giorni */}
      <div className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-4 shadow-lg shadow-black/30">
        <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="font-medium">Volume 7 Giorni</span>
          <Footprints
            className="h-4 w-4 text-emerald-400"
            aria-hidden="true"
          />
        </div>
        <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
          <span className="text-xl font-bold text-emerald-300">
            {vol7dKm.toFixed(1)}
          </span>
          <span className="text-xs text-zinc-400">km</span>
        </div>
        <div className="mt-1 font-mono text-[11px] tabular-nums text-zinc-400">
          <strong className="text-zinc-200">{last7dWorkouts.length}</strong>{" "}
          {last7dWorkouts.length === 1 ? "sessione" : "sessioni"} ·{" "}
          <strong className="text-zinc-200">{Math.round(load7dAu)}</strong> AU
        </div>
      </div>

      {/* 4. Nutrizione & Acqua */}
      <div className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-4 shadow-lg shadow-black/30">
        <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="font-medium">Intake &amp; Acqua</span>
          <Droplet className="h-4 w-4 text-sky-400" aria-hidden="true" />
        </div>
        <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
          <span className="text-xl font-bold text-zinc-50">
            {todayNutrition ? todayNutrition.calories_kcal : 0}
          </span>
          <span className="text-xs text-zinc-400">kcal</span>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] tabular-nums text-sky-300">
            {todayNutrition ? todayNutrition.water_ml : 0} ml
          </span>
          <button
            type="button"
            onClick={() => onQuickAddWater(250)}
            disabled={isAddingWater}
            className="inline-flex items-center gap-0.5 rounded-lg border border-sky-500/35 bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
          >
            <Plus className="h-2.5 w-2.5" aria-hidden="true" />
            250ml
          </button>
        </div>
      </div>
    </section>
  );
}
