"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Activity, Edit3, Loader2, X } from "lucide-react";
import type { BiometricsDailyRow } from "@/types/lifeos";

interface BiometricsHistoryPanelProps {
  defaultDate: string;
  todayBiometrics: BiometricsDailyRow | null;
  history: BiometricsDailyRow[];
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

type MetricKey = "sleep" | "rhr" | "distance" | "weight";

interface MetricConfig {
  label: string;
  unit: string;
  stroke: string;
  fill: string;
  extract: (row: BiometricsDailyRow) => number;
  format: (value: number) => string;
}

function formatSleepMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

const METRIC_CONFIGS: Record<MetricKey, MetricConfig> = {
  sleep: {
    label: "Sonno",
    unit: "min",
    stroke: "#818CF8",
    fill: "rgba(129, 140, 248, 0.16)",
    extract: (r) => r.sleep_total_min,
    format: formatSleepMinutes,
  },
  rhr: {
    label: "RHR",
    unit: "bpm",
    stroke: "#FB7185",
    fill: "rgba(251, 113, 133, 0.16)",
    extract: (r) => r.resting_hr,
    format: (v) => `${Math.round(v)} bpm`,
  },
  distance: {
    label: "Volume",
    unit: "km",
    stroke: "#34D399",
    fill: "rgba(52, 211, 153, 0.16)",
    extract: (r) => r.distance_km,
    format: (v) => `${v.toFixed(1)} km`,
  },
  weight: {
    label: "Peso",
    unit: "kg",
    stroke: "#FBBF24",
    fill: "rgba(251, 191, 36, 0.16)",
    extract: (r) => r.weight_kg,
    format: (v) => `${v.toFixed(1)} kg`,
  },
};

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split("-");
  return `${parts[2] ?? ""}/${parts[1] ?? ""}`;
}

export function BiometricsHistoryPanel({
  defaultDate,
  todayBiometrics,
  history,
  onRefresh,
  onNotify,
}: BiometricsHistoryPanelProps) {
  const [selectedMetric, setSelectedMetric] = useState<MetricKey>("sleep");
  const [rangeDays, setRangeDays] = useState<14 | 30 | 90>(14);
  const [showForm, setShowForm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [sleepTotalMin, setSleepTotalMin] = useState(
    String(todayBiometrics?.sleep_total_min ?? 430)
  );
  const [sleepDeepMin, setSleepDeepMin] = useState(
    String(todayBiometrics?.sleep_deep_min ?? 85)
  );
  const [sleepRemMin, setSleepRemMin] = useState(
    String(todayBiometrics?.sleep_rem_min ?? 95)
  );
  const [sleepEfficiency, setSleepEfficiency] = useState(
    String(todayBiometrics?.sleep_efficiency ?? 90)
  );
  const [restingHr, setRestingHr] = useState(
    String(todayBiometrics?.resting_hr ?? 50)
  );
  const [hrvRmssd, setHrvRmssd] = useState(
    todayBiometrics?.hrv_rmssd != null ? String(todayBiometrics.hrv_rmssd) : "60"
  );
  const [weightKg, setWeightKg] = useState(
    String(todayBiometrics?.weight_kg ?? 71.5)
  );

  useEffect(() => {
    setSleepTotalMin(String(todayBiometrics?.sleep_total_min ?? 430));
    setSleepDeepMin(String(todayBiometrics?.sleep_deep_min ?? 85));
    setSleepRemMin(String(todayBiometrics?.sleep_rem_min ?? 95));
    setSleepEfficiency(String(todayBiometrics?.sleep_efficiency ?? 90));
    setRestingHr(String(todayBiometrics?.resting_hr ?? 50));
    setHrvRmssd(
      todayBiometrics?.hrv_rmssd != null ? String(todayBiometrics.hrv_rmssd) : ""
    );
    setWeightKg(String(todayBiometrics?.weight_kg ?? 71.5));
  }, [defaultDate, todayBiometrics]);

  const chartSlice = history.slice(-rangeDays);
  const cfg = METRIC_CONFIGS[selectedMetric];
  const values = chartSlice.map(cfg.extract);
  const minVal = values.length > 0 ? Math.min(...values) : 0;
  const maxVal = values.length > 0 ? Math.max(...values) : 1;
  const avgVal =
    values.length > 0
      ? values.reduce((s, v) => s + v, 0) / values.length
      : 0;
  const latestVal = values.length > 0 ? values[values.length - 1]! : 0;

  const svgWidth = 360;
  const svgHeight = 120;
  const padX = 12;
  const padY = 14;
  const span = Math.max(maxVal - minVal, 0.5);

  const points = chartSlice.map((row, idx) => {
    const x =
      chartSlice.length <= 1
        ? svgWidth / 2
        : padX + (idx / (chartSlice.length - 1)) * (svgWidth - padX * 2);
    const val = cfg.extract(row);
    const norm = (val - minVal) / span;
    const y = svgHeight - padY - norm * (svgHeight - padY * 2);
    return { x, y, val, date: row.date };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L${points[points.length - 1]!.x.toFixed(1)},${svgHeight - padY} L${points[0]!.x.toFixed(1)},${svgHeight - padY} Z`
      : "";

  const totalSleep = todayBiometrics?.sleep_total_min ?? 0;
  const deepPct =
    totalSleep > 0
      ? Math.round(((todayBiometrics?.sleep_deep_min ?? 0) / totalSleep) * 100)
      : 0;
  const remPct =
    totalSleep > 0
      ? Math.round(((todayBiometrics?.sleep_rem_min ?? 0) / totalSleep) * 100)
      : 0;
  const lightPct = Math.max(0, 100 - deepPct - remPct);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSaving(true);
    try {
      const response = await fetch("/api/logs/biometrics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: defaultDate,
          sleepTotalMin: Math.round(Number(sleepTotalMin) || 0),
          sleepDeepMin: Math.round(Number(sleepDeepMin) || 0),
          sleepRemMin: Math.round(Number(sleepRemMin) || 0),
          sleepEfficiency: Number(sleepEfficiency) || 0,
          restingHr: Math.round(Number(restingHr) || 50),
          hrvRmssd: hrvRmssd.trim() ? Number(hrvRmssd) : null,
          weightKg: Number(weightKg) || 70,
        }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Errore aggiornamento biometria");
      }

      setShowForm(false);
      onNotify("success", "Dati biometrici di oggi salvati.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore salvataggio biometria."
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section
      aria-label="Biometria e trend 14 giorni"
      className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-5 shadow-xl shadow-black/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-100">
              Biometria &amp; Trend ({rangeDays}g)
            </h3>
            <p className="text-xs text-zinc-400">
              Architettura sonno, RHR, carico e peso
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-indigo-500/40 hover:text-indigo-200"
        >
          {showForm ? (
            <>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chiudi</span>
            </>
          ) : (
            <>
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Aggiorna</span>
            </>
          )}
        </button>
      </div>

      {/* Sleep Breakdown Bar */}
      {todayBiometrics && totalSleep > 0 && (
        <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-zinc-200">
              Fasi Sonno Oggi
            </span>
            <span className="font-mono text-[11px] tabular-nums text-zinc-400">
              Profondo {todayBiometrics.sleep_deep_min}m · REM{" "}
              {todayBiometrics.sleep_rem_min}m
            </span>
          </div>
          <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-900">
            <div
              className="bg-indigo-500"
              style={{ width: `${deepPct}%` }}
              title={`Profondo ${deepPct}%`}
            />
            <div
              className="bg-sky-400"
              style={{ width: `${remPct}%` }}
              title={`REM ${remPct}%`}
            />
            <div
              className="bg-zinc-600"
              style={{ width: `${lightPct}%` }}
              title={`Leggero ${lightPct}%`}
            />
          </div>
          <div className="mt-2 flex items-center gap-4 text-[10px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-indigo-500" />
              Profondo {deepPct}%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-sky-400" />
              REM {remPct}%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-zinc-600" />
              Leggero {lightPct}%
            </span>
          </div>
        </div>
      )}

      {/* Metric Tabs + Window Range Selector */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(METRIC_CONFIGS) as MetricKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setSelectedMetric(key)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                selectedMetric === key
                  ? "bg-zinc-100 text-zinc-950"
                  : "border border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {METRIC_CONFIGS[key].label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950/70 p-0.5 font-mono text-[10px]">
          {([14, 30, 90] as const).map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => setRangeDays(days)}
              className={`rounded-md px-2 py-0.5 font-semibold transition ${
                rangeDays === days
                  ? "bg-indigo-500 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {days}g
            </button>
          ))}
        </div>
      </div>

      {/* SVG Trend Chart */}
      {chartSlice.length > 0 ? (
        <div className="mt-3 rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-3">
          <div className="mb-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-zinc-400">
            <span>
              Min <strong className="text-zinc-200">{cfg.format(minVal)}</strong>
            </span>
            <span>
              Media <strong className="text-zinc-200">{cfg.format(avgVal)}</strong>
            </span>
            <span>
              Oggi{" "}
              <strong style={{ color: cfg.stroke }}>
                {cfg.format(latestVal)}
              </strong>
            </span>
          </div>

          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="h-28 w-full overflow-visible"
            role="img"
            aria-label={`Grafico trend ${cfg.label}`}
          >
            {areaPath && <path d={areaPath} fill={cfg.fill} />}
            {linePath && (
              <path
                d={linePath}
                fill="none"
                stroke={cfg.stroke}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {points.map((pt) => (
              <circle
                key={pt.date}
                cx={pt.x}
                cy={pt.y}
                r="2.8"
                fill={cfg.stroke}
              >
                <title>
                  {pt.date}: {cfg.format(pt.val)}
                </title>
              </circle>
            ))}
          </svg>

          <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-500">
            <span>{formatShortDate(chartSlice[0]!.date)}</span>
            <span>
              {formatShortDate(chartSlice[chartSlice.length - 1]!.date)}
            </span>
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
          Nessuno storico biometrico disponibile.
        </div>
      )}

      {/* Manual Biometrics Update Form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-4 space-y-3 rounded-xl border border-indigo-500/30 bg-zinc-950/80 p-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Sonno tot (min)</span>
              <input
                type="number"
                min="0"
                max="1440"
                value={sleepTotalMin}
                onChange={(e) => setSleepTotalMin(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Profondo (min)</span>
              <input
                type="number"
                min="0"
                max="1440"
                value={sleepDeepMin}
                onChange={(e) => setSleepDeepMin(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">REM (min)</span>
              <input
                type="number"
                min="0"
                max="1440"
                value={sleepRemMin}
                onChange={(e) => setSleepRemMin(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Efficienza (%)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={sleepEfficiency}
                onChange={(e) => setSleepEfficiency(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">RHR (bpm)</span>
              <input
                type="number"
                min="25"
                max="200"
                value={restingHr}
                onChange={(e) => setRestingHr(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">HRV (ms)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="300"
                value={hrvRmssd}
                onChange={(e) => setHrvRmssd(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Peso (kg)</span>
              <input
                type="number"
                step="0.1"
                min="30"
                max="250"
                value={weightKg}
                onChange={(e) => setWeightKg(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-indigo-400 disabled:opacity-60"
          >
            {isSaving && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            )}
            <span>{isSaving ? "Salvataggio…" : "Salva Biometria di Oggi"}</span>
          </button>
        </form>
      )}
    </section>
  );
}
