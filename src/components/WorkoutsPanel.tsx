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
      return <Bike className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />;
    case "STRENGTH":
      return (
        <Dumbbell className="h-3.5 w-3.5 text-[#5C3D21]" aria-hidden="true" />
      );
    case "RUNNING":
      return (
        <Footprints
          className="h-3.5 w-3.5 text-[#14532D]"
          aria-hidden="true"
        />
      );
    default:
      return (
        <Activity className="h-3.5 w-3.5 text-[#55555C]" aria-hidden="true" />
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
      className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#CBEAD3] text-[#14532D]">
            <Footprints className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-[#141414]">
              Diario Allenamenti
            </h3>
            <p className="text-xs text-[#66666E]">
              Sessioni sincronizzate dal Watch e inserimenti manuali
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E]"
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

      {/* Pastel Summary Strip */}
      <div className="mt-4 grid grid-cols-3 gap-2.5">
        <div className="rounded-[18px] bg-[#CBEAD3] px-3.5 py-2.5">
          <div className="text-[11px] font-semibold text-[#2E4E38]">7 Giorni</div>
          <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#141414]">
            {total7dKm.toFixed(1)} km
          </div>
        </div>
        <div className="rounded-[18px] bg-[#F5F5F0] px-3.5 py-2.5">
          <div className="text-[11px] font-semibold text-[#66666E]">28 Giorni</div>
          <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#141414]">
            {total28dKm.toFixed(1)} km
          </div>
        </div>
        <div className="rounded-[18px] bg-[#E5D1F5] px-3.5 py-2.5">
          <div className="text-[11px] font-semibold text-[#47335C]">Passo Medio</div>
          <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#141414]">
            {avgRunPace ?? "—"}
          </div>
        </div>
      </div>

      {/* Quick Add Workout Form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-4 space-y-3 rounded-[20px] bg-[#F5F5F0] p-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Tipo</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as WorkoutTypeOption)}
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 text-xs text-[#141414] outline-none focus:border-[#111111]"
              >
                {Object.entries(WORKOUT_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Data</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Distanza (km)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="200"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Durata (min)</span>
              <input
                type="number"
                min="1"
                max="600"
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
                required
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">FC Media (bpm)</span>
              <input
                type="number"
                min="0"
                max="240"
                value={avgHr}
                onChange={(e) => setAvgHr(e.target.value)}
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Sforzo RPE (0–10)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="10"
                value={rpe}
                onChange={(e) => setRpe(e.target.value)}
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-semibold text-[#55555C]">Note sessione</span>
            <input
              type="text"
              maxLength={240}
              placeholder="Es. Corsa facile Parco Forlanini, ottime sensazioni"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#141414] placeholder:text-[#8E8E95] outline-none focus:border-[#111111]"
            />
          </label>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E] disabled:opacity-60"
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
        <div className="mt-4 rounded-[20px] bg-[#F5F5F0] p-4 text-center text-xs text-[#66666E]">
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
                className="flex items-start justify-between gap-3 rounded-[20px] bg-[#F5F5F0] p-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#141414] shadow-xs">
                      <WorkoutTypeIcon type={w.type} />
                      <span>
                        {WORKOUT_TYPE_LABELS[w.type as WorkoutTypeOption] ??
                          w.type}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[#55555C]">
                      {formatShortDate(w.date)}
                    </span>
                    <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#66666E]">
                      {w.source === "manual" ? "Manuale" : "Watch / Health"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs tabular-nums text-[#33333A]">
                    {w.distance_km > 0 && (
                      <strong className="text-[#14532D]">
                        {w.distance_km.toFixed(1)} km
                      </strong>
                    )}
                    <span>{Math.round(w.duration_min)} min</span>
                    {pace && <span>@ {pace}</span>}
                    {w.avg_hr > 0 && (
                      <span className="font-semibold text-[#9F2432]">
                        {w.avg_hr} bpm
                      </span>
                    )}
                    <span className="text-[#66666E]">
                      {Math.round(w.training_load_au)} AU
                    </span>
                  </div>

                  {w.notes && (
                    <p className="text-xs text-[#55555C]">{w.notes}</p>
                  )}
                </div>

                {workoutId && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(workoutId)}
                    disabled={deletingId === workoutId}
                    aria-label="Elimina allenamento"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-[#66666E] shadow-xs transition hover:bg-[#FCE3E5] hover:text-[#9F2432] disabled:opacity-40"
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
