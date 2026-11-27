"use client";

import { useState, type FormEvent } from "react";
import {
  Activity,
  Bike,
  Dumbbell,
  Footprints,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { WorkoutLogRow } from "@/types/lifeos";

interface WorkoutsPanelProps {
  defaultDate: string;
  workouts: WorkoutLogRow[];
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

type WorkoutTypeOption =
  | "RUNNING"
  | "STRENGTH"
  | "CYCLING"
  | "MOBILITY"
  | "WALKING";

const WORKOUT_TYPE_LABELS: Record<WorkoutTypeOption, string> = {
  RUNNING: "Corsa",
  STRENGTH: "Forza",
  CYCLING: "Bici",
  MOBILITY: "Mobilità",
  WALKING: "Camminata",
};

function formatPace(distanceKm: number, durationMin: number): string | null {
  if (distanceKm <= 0.2 || durationMin <= 0) return null;
  const secPerKm = Math.round((durationMin * 60) / distanceKm);
  const mins = Math.floor(secPerKm / 60);
  const secs = secPerKm % 60;
  return `${mins}:${String(secs).padStart(2, "0")}/km`;
}

function formatShortDate(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    day: "2-digit",
    month: "short",
  }).format(d);
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function WorkoutTypeIcon({ type }: { type: string }) {
  switch (type.toUpperCase()) {
    case "CYCLING":
      return <Bike className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />;
    case "STRENGTH":
      return (
        <Dumbbell className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
      );
    case "RUNNING":
      return (
        <Footprints
          className="h-3.5 w-3.5 text-emerald-400"
          aria-hidden="true"
        />
      );
    default:
      return (
        <Activity className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />
      );
  }
}

export function WorkoutsPanel({
  defaultDate,
  workouts,
  onRefresh,
  onNotify,
}: WorkoutsPanelProps) {
  const [showForm, setShowForm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [type, setType] = useState<WorkoutTypeOption>("RUNNING");
  const [date, setDate] = useState(defaultDate);
  const [distanceKm, setDistanceKm] = useState("8.0");
  const [durationMin, setDurationMin] = useState("45");
  const [avgHr, setAvgHr] = useState("150");
  const [rpe, setRpe] = useState("6");
  const [notes, setNotes] = useState("");

  const cutoff7d = shiftIsoDate(defaultDate, -6);
  const last7d = workouts.filter(
    (w) => w.date >= cutoff7d && w.date <= defaultDate
  );
  const total7dKm = last7d.reduce((s, w) => s + w.distance_km, 0);
  const total28dKm = workouts.reduce((s, w) => s + w.distance_km, 0);

  const runningWorkouts = workouts.filter(
    (w) => w.type.toUpperCase() === "RUNNING" && w.distance_km > 0
  );
  const totalRunKm = runningWorkouts.reduce((s, w) => s + w.distance_km, 0);
  const totalRunMin = runningWorkouts.reduce((s, w) => s + w.duration_min, 0);
  const avgRunPace = formatPace(totalRunKm, totalRunMin);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSaving(true);
    try {
      const response = await fetch("/api/workouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          type,
          durationMin: Number(durationMin) || 30,
          distanceKm: Number(distanceKm) || 0,
          avgHr: Math.round(Number(avgHr) || 0),
          perceivedExertion: Number(rpe) || 5,
          notes: notes.trim() || undefined,
        }),
      });

      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Impossibile salvare allenamento");
      }

      setNotes("");
      setShowForm(false);
      onNotify("success", "Allenamento registrato e carico aggiornato.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore salvataggio allenamento."
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      const response = await fetch(`/api/workouts/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Eliminazione non riuscita");
      }
      onNotify("info", "Allenamento rimosso dal diario.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore durante l'eliminazione."
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section
      aria-label="Registro allenamenti"
      className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-5 shadow-xl shadow-black/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
            <Footprints className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-100">
              Diario Allenamenti
            </h3>
            <p className="text-xs text-zinc-400">
              Tutte le sessioni registrate da Health Connect e manuali
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
        >
          {showForm ? (
            <>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chiudi</span>
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Registra</span>
            </>
          )}
        </button>
      </div>

      {/* Summary Strip */}
      <div className="mt-3.5 grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2">
          <div className="text-[11px] text-zinc-400">7 Giorni</div>
          <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-emerald-300">
            {total7dKm.toFixed(1)} km
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2">
          <div className="text-[11px] text-zinc-400">28 Giorni</div>
          <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-zinc-100">
            {total28dKm.toFixed(1)} km
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2">
          <div className="text-[11px] text-zinc-400">Passo Medio</div>
          <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-zinc-100">
            {avgRunPace ?? "—"}
          </div>
        </div>
      </div>

      {/* Quick Add Workout Form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-4 space-y-3 rounded-xl border border-emerald-500/30 bg-zinc-950/80 p-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Tipo</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as WorkoutTypeOption)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
              >
                {Object.entries(WORKOUT_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Data</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Distanza (km)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="200"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Durata (min)</span>
              <input
                type="number"
                min="1"
                max="600"
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">FC Media (bpm)</span>
              <input
                type="number"
                min="0"
                max="240"
                value={avgHr}
                onChange={(e) => setAvgHr(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Sforzo RPE (0–10)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="10"
                value={rpe}
                onChange={(e) => setRpe(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="text-zinc-400">Note sessione</span>
            <input
              type="text"
              maxLength={240}
              placeholder="Es. Corsa facile Parco Forlanini, ottime sensazioni"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-emerald-500"
            />
          </label>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
          >
            {isSaving && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            )}
            <span>{isSaving ? "Salvataggio…" : "Salva Allenamento"}</span>
          </button>
        </form>
      )}

      {/* Workouts List */}
      {workouts.length === 0 ? (
        <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
          Nessun allenamento registrato negli ultimi 28 giorni.
        </div>
      ) : (
        <div className="mt-4 max-h-96 space-y-2 overflow-y-auto pr-1">
          {workouts.map((w, idx) => {
            const pace = formatPace(w.distance_km, w.duration_min);
            const workoutId = w.id;
            return (
              <div
                key={workoutId ?? `${w.date}-${w.performed_at}-${idx}`}
                className="flex items-start justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/65 p-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-zinc-200">
                      <WorkoutTypeIcon type={w.type} />
                      <span>
                        {WORKOUT_TYPE_LABELS[w.type as WorkoutTypeOption] ??
                          w.type}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] font-medium text-zinc-400">
                      {formatShortDate(w.date)}
                    </span>
                    <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                      {w.source === "manual" ? "Manuale" : "Health Connect"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs tabular-nums text-zinc-200">
                    {w.distance_km > 0 && (
                      <strong className="text-emerald-300">
                        {w.distance_km.toFixed(1)} km
                      </strong>
                    )}
                    <span>{Math.round(w.duration_min)} min</span>
                    {pace && <span className="text-zinc-300">@ {pace}</span>}
                    {w.avg_hr > 0 && (
                      <span className="text-rose-300">{w.avg_hr} bpm</span>
                    )}
                    <span className="text-zinc-400">
                      {Math.round(w.training_load_au)} AU
                    </span>
                  </div>

                  {w.notes && (
                    <p className="text-xs text-zinc-400">{w.notes}</p>
                  )}
                </div>

                {workoutId && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(workoutId)}
                    disabled={deletingId === workoutId}
                    aria-label="Elimina allenamento"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-500 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                  >
                    {deletingId === workoutId ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
