"use client";

import {
  Droplet,
  Flame,
  Footprints,
  HeartPulse,
  Moon,
  Plus,
} from "lucide-react";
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

function getItalianWeekdayInitial(dateStr: string): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return "•";
  const labels = ["D", "L", "M", "M", "G", "V", "S"];
  return labels[dt.getUTCDay()] ?? "•";
}

function buildWeightCurve(history: BiometricsDailyRow[]): {
  linePath: string;
  lastX: number;
  lastY: number;
} {
  const slice = history.slice(-10).filter((r) => r.weight_kg > 0);
  const values =
    slice.length >= 2 ? slice.map((r) => r.weight_kg) : [0, 0];

  const width = 320;
  const height = 58;
  const padX = 12;
  const padY = 10;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 0.4);

  const pts = values.map((val, idx) => {
    const x =
      values.length <= 1
        ? width / 2
        : padX + (idx / (values.length - 1)) * (width - padX * 2);
    const y =
      padY + (1 - (val - min) / span) * (height - padY * 2);
    return { x, y };
  });

  const linePath = pts
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");
  const last = pts[pts.length - 1] ?? { x: width - padX, y: height / 2 };

  return { linePath, lastX: last.x, lastY: last.y };
}

function buildHeartWaveform(history: BiometricsDailyRow[]): number[] {
  const recent = history.slice(-16).map((r) => r.resting_hr).filter((v) => v > 0);
  if (recent.length >= 6) {
    const min = Math.min(...recent);
    const max = Math.max(...recent);
    const span = Math.max(max - min, 4);
    return recent.map((v) => 0.25 + ((v - min) / span) * 0.7);
  }
  return [0.35, 0.62, 0.48, 0.85, 0.55, 0.72, 0.4, 0.9, 0.6, 0.52, 0.78, 0.44];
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
    .filter((b) => b.date < date && b.sleep_total_min > 0)
    .slice(-14);
  const avgSleep14d =
    priorBio.length > 0
      ? Math.round(
          priorBio.reduce((s, r) => s + r.sleep_total_min, 0) / priorBio.length
        )
      : null;

  const sleepDelta =
    todayBiometrics &&
    todayBiometrics.sleep_total_min > 0 &&
    avgSleep14d !== null
      ? todayBiometrics.sleep_total_min - avgSleep14d
      : null;

  const last7Dates = Array.from({ length: 7 }, (_, i) =>
    shiftIsoDate(date, i - 6)
  );
  const workoutDatesSet = new Set(workoutsHistory.map((w) => w.date));
  const last7dWorkouts = workoutsHistory.filter(
    (w) => w.date >= (last7Dates[0] ?? date) && w.date <= date
  );
  const activeDaysCount = last7Dates.filter((d) => workoutDatesSet.has(d)).length;
  const vol7dKm = last7dWorkouts.reduce((s, w) => s + w.distance_km, 0);
  const load7dAu = last7dWorkouts.reduce((s, w) => s + w.training_load_au, 0);

  const waterMl = todayNutrition ? todayNutrition.water_ml : 0;
  const waterGlasses = Math.min(8, Math.round(waterMl / 250));
  const caloriesKcal = todayNutrition ? todayNutrition.calories_kcal : 0;

  const curve = buildWeightCurve(biometricsHistory);
  const waveBars = buildHeartWaveform(biometricsHistory);

  return (
    <section
      aria-label="Panoramica metriche giornaliere"
      className="space-y-3"
    >
      {/* Top Wide Mint Card: Sleep & Weight */}
      <div className="rounded-[28px] bg-[#CBEAD3] p-5 text-[#141414]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
              <Moon className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <div className="text-xs font-semibold text-[#2E4E38]">
                Sonno &amp; Peso
              </div>
              <div className="flex flex-wrap items-baseline gap-2 text-xs text-[#2E4E38]">
                {todayBiometrics && todayBiometrics.sleep_total_min > 0 ? (
                  <>
                    <span>Eff. {Math.round(todayBiometrics.sleep_efficiency)}%</span>
                    {(todayBiometrics.sleep_deep_min > 0 ||
                      todayBiometrics.sleep_rem_min > 0) && (
                      <span>
                        Deep {todayBiometrics.sleep_deep_min}m · REM{" "}
                        {todayBiometrics.sleep_rem_min}m
                      </span>
                    )}
                    {sleepDelta !== null && (
                      <span>
                        ({sleepDelta >= 0 ? `+${sleepDelta}` : sleepDelta} min vs 14g)
                      </span>
                    )}
                  </>
                ) : (
                  <span>In attesa di sincronizzazione Pixel Watch 4</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-baseline gap-4 font-mono tabular-nums">
            <div className="text-right">
              <span className="text-2xl font-bold tracking-tight text-[#141414] sm:text-3xl">
                {todayBiometrics && todayBiometrics.sleep_total_min > 0
                  ? formatDurationHm(todayBiometrics.sleep_total_min)
                  : "—"}
              </span>
            </div>
            <div className="border-l border-black/10 pl-4 text-right">
              <span className="text-2xl font-bold tracking-tight text-[#141414] sm:text-3xl">
                {todayBiometrics && todayBiometrics.weight_kg > 0
                  ? todayBiometrics.weight_kg.toFixed(1)
                  : "—"}
              </span>
              <span className="ml-1 text-xs font-semibold text-[#2E4E38]">
                kg
              </span>
            </div>
          </div>
        </div>

        {/* Minimal curve like reference Weight card */}
        <div className="mt-3">
          <svg
            viewBox="0 0 320 58"
            className="h-12 w-full overflow-visible"
            aria-hidden="true"
          >
            <path
              d={curve.linePath}
              fill="none"
              stroke="rgba(20, 20, 20, 0.45)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle
              cx={curve.lastX}
              cy={curve.lastY}
              r="4"
              fill="#111111"
            />
          </svg>
        </div>
      </div>

      {/* Middle Pastel Bento Grid: Tall Lavender (Heart) + Stacked Blue (Water) & Peach (Calories) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* Tall Lavender: Heart Rate & HRV */}
        <div className="flex flex-col justify-between rounded-[28px] bg-[#E5D1F5] p-5 text-[#141414]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
                <HeartPulse className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <div className="text-xs font-semibold text-[#47335C]">
                  Frequenza Cardiaca
                </div>
                <div className="font-mono text-[11px] text-[#47335C]">
                  HRV{" "}
                  <strong>
                    {todayBiometrics?.hrv_rmssd != null
                      ? `${todayBiometrics.hrv_rmssd} ms`
                      : "—"}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          {/* Vertical bar waveform matching reference Heart Rate card */}
          <div
            className="my-4 flex h-16 items-center justify-between gap-1.5 px-1"
            aria-hidden="true"
          >
            {waveBars.map((ratio, idx) => (
              <span
                key={idx}
                className="w-1.5 rounded-full bg-[#3A284C]/35"
                style={{ height: `${Math.round(ratio * 100)}%` }}
              />
            ))}
          </div>

          <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-[#141414]">
              {todayBiometrics && todayBiometrics.resting_hr > 0
                ? todayBiometrics.resting_hr
                : "—"}
            </span>
            <span className="text-xs font-semibold text-[#47335C]">
              bpm RHR
            </span>
          </div>
        </div>

        {/* Right Stack: Water + Calories */}
        <div className="grid grid-cols-1 gap-3">
          {/* Sky Blue: Water */}
          <div className="flex flex-col justify-between rounded-[28px] bg-[#CBE5F5] p-4.5 text-[#141414]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
                  <Droplet className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="text-xs font-semibold text-[#234358]">
                  Acqua
                </span>
              </div>

              <button
                type="button"
                onClick={() => onQuickAddWater(250)}
                disabled={isAddingWater}
                className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-3 py-1 font-mono text-[11px] font-bold text-white transition hover:bg-[#2A2A2E] active:scale-[0.98] disabled:opacity-50"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>250ml</span>
              </button>
            </div>

            <div className="mt-3 flex items-baseline justify-between font-mono tabular-nums">
              <div>
                <span className="text-2xl font-bold tracking-tight text-[#141414]">
                  {waterGlasses}
                  <span className="text-base font-medium text-[#234358]">/8</span>
                </span>
                <span className="ml-1.5 text-xs font-medium text-[#234358]">
                  bicchieri
                </span>
              </div>
              <span className="text-xs font-semibold text-[#234358]">
                {waterMl} ml
              </span>
            </div>
          </div>

          {/* Warm Peach: Calories */}
          <div className="flex flex-col justify-between rounded-[28px] bg-[#F4D8BA] p-4.5 text-[#141414]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
                  <Flame className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="text-xs font-semibold text-[#5C3D21]">
                  Calorie
                </span>
              </div>

              <span className="rounded-full bg-white/75 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#5C3D21]">
                {todayNutrition
                  ? `${Math.round(todayNutrition.carbs_g)}C · ${Math.round(todayNutrition.protein_g)}P · ${Math.round(todayNutrition.fat_g)}F`
                  : "0C · 0P · 0F"}
              </span>
            </div>

            <div className="mt-3 flex items-baseline gap-1.5 font-mono tabular-nums">
              <span className="text-2xl font-bold tracking-tight text-[#141414]">
                {caloriesKcal}
              </span>
              <span className="text-xs font-semibold text-[#5C3D21]">kcal</span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Full-Width Mint Card: 7-Day Activity Strip */}
      <div className="rounded-[28px] bg-[#CBEAD8] p-5 text-[#141414]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
              <Footprints className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <div className="text-xs font-semibold text-[#274C38]">
                Attività · Volume 7 Giorni
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[#274C38]">
                <strong>{vol7dKm.toFixed(1)} km</strong> ·{" "}
                <strong>{Math.round(load7dAu)}</strong> AU
              </div>
            </div>
          </div>

          <span className="rounded-full bg-white/80 px-3 py-1 font-mono text-xs font-bold text-[#141414]">
            {activeDaysCount} giorni su 7
          </span>
        </div>

        <div className="mt-4 grid grid-cols-7 gap-2">
          {last7Dates.map((day) => {
            const active = workoutDatesSet.has(day);
            const initial = getItalianWeekdayInitial(day);
            return (
              <div key={day} className="flex flex-col items-center gap-1.5">
                <div
                  title={`${day}${active ? " • Corsa / Allenamento registrato" : " • Riposo"}`}
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition sm:h-10 sm:w-10 ${
                    active
                      ? "bg-white text-[#141414] shadow-xs"
                      : "border border-[#274C38]/25 bg-white/30 text-[#274C38]/60"
                  }`}
                >
                  <Footprints className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
                <span
                  className={`font-mono text-[10px] font-bold ${
                    day === date ? "text-[#111111]" : "text-[#274C38]/80"
                  }`}
                >
                  {initial}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
