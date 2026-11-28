"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Download,
  HeartPulse,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Watch,
  X,
} from "lucide-react";
import { buildWatchStructuredWorkout } from "@/lib/training-plan/watch-export";
import type {
  PlanSessionStatus,
  TrainingPlanRow,
  TrainingPlanSessionRow,
  WorkoutBlockPhase,
} from "@/types/lifeos";

interface TrainingPlanPanelProps {
  defaultDate: string;
  activePlan: TrainingPlanRow | null;
  sessions: TrainingPlanSessionRow[];
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const STATUS_BADGE: Record<
  PlanSessionStatus,
  { label: string; className: string }
> = {
  PLANNED: {
    label: "Pianificata",
    className: "border-zinc-700/80 bg-zinc-800/70 text-zinc-300",
  },
  COMPLETED: {
    label: "Completata Watch",
    className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
  PARTIAL: {
    label: "Parziale",
    className: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
  ADAPTED: {
    label: "Adattata AI",
    className: "border-sky-500/40 bg-sky-500/15 text-sky-300",
  },
  SKIPPED: {
    label: "Saltata",
    className: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  },
};

const PHASE_BADGE: Record<WorkoutBlockPhase, string> = {
  WARMUP: "border-zinc-700 bg-zinc-900 text-zinc-300",
  MAIN: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  INTERVAL: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  RECOVERY: "border-sky-500/35 bg-sky-500/10 text-sky-300",
  COOLDOWN: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

function formatShortDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    weekday: "short",
    day: "2-digit",
    month: "short",
  }).format(parsed);
}

function formatPaceDelta(deltaSec: number | null): string | null {
  if (deltaSec === null) return null;
  if (deltaSec === 0) return "0 s/km (in target)";
  if (deltaSec < 0) return `${deltaSec} s/km (più veloce)`;
  return `+${deltaSec} s/km (più lento)`;
}

export function TrainingPlanPanel({
  defaultDate,
  activePlan,
  sessions,
  onRefresh,
  onNotify,
}: TrainingPlanPanelProps) {
  const [showImporter, setShowImporter] = useState<boolean>(!activePlan);
  const [name, setName] = useState<string>("");
  const [goal, setGoal] = useState<string>("");
  const [startDate, setStartDate] = useState<string>(defaultDate);
  const [rawText, setRawText] = useState<string>("");
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [copiedSessionId, setCopiedSessionId] = useState<string | null>(null);
  const [expandedWatchIds, setExpandedWatchIds] = useState<Record<string, boolean>>({});

  const stats = useMemo(() => {
    const runningSessions = sessions.filter((s) => s.session_type !== "REST");
    const completedSessions = runningSessions.filter(
      (s) => s.status === "COMPLETED" || s.status === "PARTIAL"
    );
    const deltas = completedSessions
      .map((s) => s.pace_delta_sec_per_km)
      .filter((d): d is number => d !== null);
    const avgDelta =
      deltas.length > 0
        ? Math.round(deltas.reduce((sum, d) => sum + d, 0) / deltas.length)
        : null;

    return {
      totalRun: runningSessions.length,
      doneRun: completedSessions.length,
      avgDelta,
    };
  }, [sessions]);

  async function handleImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rawText.trim().length < 10) {
      onNotify(
        "error",
        "Incolla il piano completo di Gemini (almeno 10 caratteri)."
      );
      return;
    }

    setIsImporting(true);
    try {
      const response = await fetch("/api/training-plan/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || undefined,
          goal: goal.trim() || undefined,
          startDate: startDate || defaultDate,
          rawText,
        }),
      });
      const body = (await response.json()) as {
        error?: string;
        sessions?: TrainingPlanSessionRow[];
        matchedCount?: number;
      };
      if (!response.ok) {
        throw new Error(body.error || "Errore durante l'importazione.");
      }

      const count = body.sessions?.length ?? 0;
      const matched = body.matchedCount ?? 0;
      onNotify(
        "success",
        matched > 0
          ? `Piano Gemini importato (${count} sedute) e ${matched} uscite abbinate automaticamente dal Watch!`
          : `Piano Gemini importato (${count} sedute strutturate pronte).`
      );
      setShowImporter(false);
      setRawText("");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error
          ? err.message
          : "Impossibile importare il piano Gemini."
      );
    } finally {
      setIsImporting(false);
    }
  }

  async function handleDeletePlan() {
    setIsDeleting(true);
    try {
      const response = await fetch("/api/training-plan", {
        method: "DELETE",
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Errore eliminazione piano.");
      }
      onNotify("info", "Piano di allenamento attivo rimosso.");
      setShowImporter(true);
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore rimozione piano."
      );
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleCopySessionJson(session: TrainingPlanSessionRow) {
    try {
      const watchWorkout = buildWatchStructuredWorkout(session);
      await navigator.clipboard.writeText(
        JSON.stringify(watchWorkout.healthConnectRecord, null, 2)
      );
      setCopiedSessionId(session.id);
      onNotify(
        "success",
        `Record Health Connect copiato per "${session.title}".`
      );
      window.setTimeout(() => {
        setCopiedSessionId((prev) => (prev === session.id ? null : prev));
      }, 2000);
    } catch {
      onNotify("error", "Impossibile copiare negli appunti.");
    }
  }

  function toggleWatchDrawer(sessionId: string, isToday: boolean) {
    setExpandedWatchIds((prev) => {
      const current = prev[sessionId] ?? isToday;
      return { ...prev, [sessionId]: !current };
    });
  }

  return (
    <section className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-bold tracking-tight text-zinc-100">
              Piano Corsa Gemini & Auto-Adattamento Watch
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            Incolla la scheda da Gemini: LifeOS crea i blocchi strutturati, li abbina alle corse del Pixel Watch 4 e li adatta al tuo stato fisico.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activePlan && (
            <>
              <button
                type="button"
                onClick={() => setShowImporter((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
              >
                {showImporter ? (
                  <>
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Chiudi Import</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Nuovo Piano</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleDeletePlan()}
                aria-label="Rimuovi piano attivo"
                className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              >
                {isDeleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {showImporter && (
        <form
          onSubmit={(e) => void handleImport(e)}
          className="mt-4 space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Nome Piano
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Es. Mezza Maratona Sub-1h55"
                className="mt-1 w-full rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Obiettivo (opzionale)
              </span>
              <input
                type="text"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Es. 21.1 km @ 5:25/km"
                className="mt-1 w-full rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Data Inizio
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Incolla qui il piano generato da Gemini
            </span>
            <textarea
              rows={6}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`Esempio:\nSettimana 1\nLunedì: Riposo completo\nMartedì: Corsa Facile 8 km @ 5:50/km\nGiovedì: Ripetute 6x1000m @ 5:05/km (recupero 2' jog)\nDomenica: Lungo progressivo 15 km @ 5:35/km`}
              className="mt-1 w-full rounded-lg border border-zinc-700/80 bg-zinc-950 p-3 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isImporting}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {isImporting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Strutturazione in corso...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Importa e Struttura Piano</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {activePlan && (
        <div className="mt-4 space-y-3">
          {/* Plan header & Pixel Watch 4 matching KPI strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/90 bg-zinc-900/50 px-3.5 py-2.5">
            <div>
              <div className="text-xs font-bold text-zinc-100">
                {activePlan.name}
              </div>
              {activePlan.goal && (
                <div className="text-[11px] text-zinc-400">
                  Obiettivo: {activePlan.goal}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-200">
                <CheckCircle2
                  className="h-3.5 w-3.5 text-emerald-400"
                  aria-hidden="true"
                />
                <span>
                  {stats.doneRun}/{stats.totalRun} uscite completate
                </span>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-200">
                <Watch className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span>
                  Delta Watch:{" "}
                  {stats.avgDelta !== null
                    ? formatPaceDelta(stats.avgDelta)
                    : "In attesa di sync corse"}
                </span>
              </div>
            </div>
          </div>

          {/* Sessions timeline */}
          <div className="space-y-2.5">
            {sessions.map((session) => {
              const badge = STATUS_BADGE[session.status];
              const isToday = session.date === defaultDate;
              const deltaText = formatPaceDelta(session.pace_delta_sec_per_km);
              const watchWorkout =
                session.session_type !== "REST"
                  ? buildWatchStructuredWorkout(session)
                  : null;
              const isWatchOpen = expandedWatchIds[session.id] ?? isToday;

              return (
                <article
                  key={session.id}
                  className={`rounded-xl border p-3 transition ${
                    isToday
                      ? "border-emerald-500/45 bg-emerald-500/[0.04]"
                      : "border-zinc-800/80 bg-zinc-900/40"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                          S{session.week_number} • {formatShortDate(session.date)}
                        </span>
                        {isToday && (
                          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                            Oggi
                          </span>
                        )}
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {watchWorkout && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                            <HeartPulse className="h-3 w-3" aria-hidden="true" />
                            {watchWorkout.watchModeLabel} • {watchWorkout.primaryHrZone.minBpm}-{watchWorkout.primaryHrZone.maxBpm} bpm
                          </span>
                        )}
                      </div>

                      <h3 className="mt-1 text-xs font-bold text-zinc-100">
                        {session.title}
                      </h3>

                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
                        <span className="inline-flex items-center gap-1">
                          <Activity className="h-3 w-3 text-zinc-500" aria-hidden="true" />
                          Target:{" "}
                          {session.session_type === "REST"
                            ? "Riposo"
                            : `${session.target_distance_km} km • ${session.target_duration_min} min @ ${session.target_pace_min_km}`}
                        </span>
                        {session.actual_distance_km !== null && (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <Watch className="h-3 w-3" aria-hidden="true" />
                            Watch: {session.actual_distance_km} km @{" "}
                            {session.actual_pace_min_km ?? "-"}
                            {deltaText ? ` (${deltaText})` : ""}
                          </span>
                        )}
                      </div>
                    </div>

                    {watchWorkout && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleWatchDrawer(session.id, isToday)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20"
                        >
                          <Watch className="h-3 w-3" aria-hidden="true" />
                          <span>Configura su Pixel Watch 4</span>
                          {isWatchOpen ? (
                            <ChevronUp className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3 w-3" aria-hidden="true" />
                          )}
                        </button>
                        <a
                          href={`/api/watch/planned-workouts?format=tcx&sessionId=${encodeURIComponent(session.id)}`}
                          download={`lifeos-workout-${session.date}.tcx`}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>Scarica .tcx</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleCopySessionJson(session)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
                        >
                          {copiedSessionId === session.id ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                              <span>Copiato</span>
                            </>
                          ) : (
                            <>
                              <ClipboardCopy className="h-3 w-3" aria-hidden="true" />
                              <span>Copia Health Connect JSON</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  {session.adaptation_note && (
                    <p className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-200">
                      Adattamento LifeOS: {session.adaptation_note}
                    </p>
                  )}

                  {session.blocks.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {session.blocks.map((block, idx) => (
                        <span
                          key={`${session.id}-b-${idx}`}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium ${PHASE_BADGE[block.phase]}`}
                        >
                          {block.repeat && block.repeat > 1
                            ? `${block.repeat}x `
                            : ""}
                          {block.label}
                          {block.targetPaceMinKm
                            ? ` @ ${block.targetPaceMinKm}`
                            : ""}
                        </span>
                      ))}
                    </div>
                  )}

                  {watchWorkout && isWatchOpen && (
                    <div className="mt-2.5 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-zinc-200">
                          Setup Fitbit Exercise — Pixel Watch 4
                        </span>
                        <span className="text-zinc-400">
                          Auto-Lap: {watchWorkout.watchSettings.autoLapKm} km • Avviso passo ±{watchWorkout.watchSettings.paceAlertBandSec}s/km
                        </span>
                      </div>
                      <ol className="mt-2 space-y-1.5">
                        {watchWorkout.blocks.map((block, bIdx) => (
                          <li
                            key={`${session.id}-wb-${bIdx}`}
                            className="rounded-lg border border-zinc-800/80 bg-zinc-900/60 px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="font-semibold text-zinc-100">
                              {bIdx + 1}.{" "}
                              {block.repetitions > 1
                                ? `Ripeti ${block.repetitions}x:`
                                : block.title}
                            </div>
                            <ul className="mt-1 space-y-0.5 pl-3 text-zinc-300">
                              {block.steps.map((step, sIdx) => (
                                <li key={`${session.id}-wb-${bIdx}-s-${sIdx}`}>
                                  • {step.title}:{" "}
                                  {step.completionGoal.type === "DISTANCE_METERS"
                                    ? `${(step.completionGoal.value / 1000).toFixed(step.completionGoal.value % 1000 === 0 ? 1 : 2)} km`
                                    : step.completionGoal.value % 60 === 0
                                      ? `${step.completionGoal.value / 60} min`
                                      : `${Math.floor(step.completionGoal.value / 60)}'${String(step.completionGoal.value % 60).padStart(2, "0")}"`}
                                  {step.paceRangeMinKm
                                    ? ` • Passo ${step.paceRangeMinKm}`
                                    : ""}
                                  {` • ${step.hrZone.minBpm}-${step.hrZone.maxBpm} bpm`}
                                </li>
                              ))}
                            </ul>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
