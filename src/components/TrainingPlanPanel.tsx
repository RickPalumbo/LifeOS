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
    className: "bg-white text-[#55555C]",
  },
  COMPLETED: {
    label: "Completata Watch",
    className: "bg-[#CBEAD3] text-[#14532D]",
  },
  PARTIAL: {
    label: "Parziale",
    className: "bg-[#F4D8BA] text-[#5C3D21]",
  },
  ADAPTED: {
    label: "Adattata AI",
    className: "bg-[#CBE5F5] text-[#1E3A5F]",
  },
  SKIPPED: {
    label: "Saltata",
    className: "bg-[#FCE3E5] text-[#9F2432]",
  },
};

const PHASE_BADGE: Record<WorkoutBlockPhase, string> = {
  WARMUP: "bg-white text-[#55555C]",
  MAIN: "bg-[#CBEAD3] text-[#14532D]",
  INTERVAL: "bg-[#F4D8BA] text-[#5C3D21]",
  RECOVERY: "bg-[#CBE5F5] text-[#1E3A5F]",
  COOLDOWN: "bg-white text-[#66666E]",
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
  const [expandedWatchIds, setExpandedWatchIds] = useState<
    Record<string, boolean>
  >({});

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
    <section className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#CBEAD3] text-[#14532D]">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-bold tracking-tight text-[#141414]">
              Piano Corsa Gemini &amp; Auto-Adattamento Watch
            </h2>
            <p className="mt-0.5 text-xs text-[#66666E]">
              Incolla la scheda da Gemini: LifeOS crea i blocchi strutturati, li abbina al Pixel Watch 4 e li adatta al tuo stato fisico.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {activePlan && (
            <>
              <button
                type="button"
                onClick={() => setShowImporter((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#F5F5F0] px-3.5 py-1.5 text-xs font-bold text-[#141414] transition hover:bg-[#EAEAE3]"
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
                className="inline-flex items-center gap-1 rounded-full bg-[#FCE3E5] px-3 py-1.5 text-xs font-bold text-[#9F2432] transition hover:bg-[#F8D0D4] disabled:opacity-50"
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
          className="mt-4 space-y-3 rounded-[22px] bg-[#F5F5F0] p-4"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#55555C]">
                Nome Piano
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Es. Mezza Maratona Sub-1h55"
                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#141414] placeholder:text-[#8E8E95] focus:border-[#111111] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#55555C]">
                Obiettivo (opzionale)
              </span>
              <input
                type="text"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Es. 21.1 km @ 5:25/km"
                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#141414] placeholder:text-[#8E8E95] focus:border-[#111111] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#55555C]">
                Data Inizio
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 font-mono text-xs text-[#141414] focus:border-[#111111] focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#55555C]">
              Incolla qui il piano generato da Gemini
            </span>
            <textarea
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`Esempio:\nSettimana 1\nLunedì: Riposo completo\nMartedì: Corsa Facile 8 km @ 5:50/km\nGiovedì: Ripetute 6x1000m @ 5:05/km (recupero 2' jog)\nDomenica: Lungo progressivo 15 km @ 5:35/km`}
              className="mt-1 w-full rounded-xl border border-black/10 bg-white p-3 text-xs leading-relaxed text-[#141414] placeholder:text-[#8E8E95] focus:border-[#111111] focus:outline-none"
            />
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isImporting}
              className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E] disabled:opacity-60"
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-[#F5F5F0] px-4 py-3">
            <div>
              <div className="text-xs font-bold text-[#141414]">
                {activePlan.name}
              </div>
              {activePlan.goal && (
                <div className="text-[11px] text-[#66666E]">
                  Obiettivo: {activePlan.goal}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 font-semibold text-[#141414] shadow-xs">
                <CheckCircle2
                  className="h-3.5 w-3.5 text-[#16A34A]"
                  aria-hidden="true"
                />
                <span>
                  {stats.doneRun}/{stats.totalRun} completate
                </span>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 font-semibold text-[#141414] shadow-xs">
                <Watch className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                <span>
                  Delta Watch:{" "}
                  {stats.avgDelta !== null
                    ? formatPaceDelta(stats.avgDelta)
                    : "In attesa di sync"}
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
                  className={`rounded-[22px] p-4 transition ${
                    isToday ? "bg-[#DCF2E2]" : "bg-[#F5F5F0]"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[#55555C]">
                          S{session.week_number} • {formatShortDate(session.date)}
                        </span>
                        {isToday && (
                          <span className="rounded-full bg-[#111111] px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                            Oggi
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold shadow-xs ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {watchWorkout && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#E5D1F5] px-2.5 py-0.5 text-[10px] font-bold text-[#4C1D95]">
                            <HeartPulse className="h-3 w-3" aria-hidden="true" />
                            {watchWorkout.watchModeLabel} •{" "}
                            {watchWorkout.primaryHrZone.minBpm}-
                            {watchWorkout.primaryHrZone.maxBpm} bpm
                          </span>
                        )}
                      </div>

                      <h3 className="mt-1.5 text-sm font-bold text-[#141414]">
                        {session.title}
                      </h3>

                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[#55555C]">
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Activity className="h-3 w-3" aria-hidden="true" />
                          Target:{" "}
                          {session.session_type === "REST"
                            ? "Riposo"
                            : `${session.target_distance_km} km • ${session.target_duration_min} min @ ${session.target_pace_min_km}`}
                        </span>
                        {session.actual_distance_km !== null && (
                          <span className="inline-flex items-center gap-1 font-bold text-[#14532D]">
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
                          className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#2A2A2E]"
                        >
                          <Watch className="h-3 w-3" aria-hidden="true" />
                          <span>Configura Watch 4</span>
                          {isWatchOpen ? (
                            <ChevronUp className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3 w-3" aria-hidden="true" />
                          )}
                        </button>
                        <a
                          href={`/api/watch/planned-workouts?format=tcx&sessionId=${encodeURIComponent(session.id)}`}
                          download={`lifeos-workout-${session.date}.tcx`}
                          className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-[#141414] shadow-xs transition hover:bg-[#EAEAE3]"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>.tcx</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleCopySessionJson(session)}
                          className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-[#141414] shadow-xs transition hover:bg-[#EAEAE3]"
                        >
                          {copiedSessionId === session.id ? (
                            <>
                              <Check
                                className="h-3 w-3 text-[#16A34A]"
                                aria-hidden="true"
                              />
                              <span>Copiato</span>
                            </>
                          ) : (
                            <>
                              <ClipboardCopy className="h-3 w-3" aria-hidden="true" />
                              <span>JSON</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  {session.adaptation_note && (
                    <p className="mt-2.5 rounded-xl bg-[#CBE5F5] px-3 py-2 text-[11px] font-medium text-[#1E3A5F]">
                      Adattamento LifeOS: {session.adaptation_note}
                    </p>
                  )}

                  {session.blocks.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {session.blocks.map((block, idx) => (
                        <span
                          key={`${session.id}-b-${idx}`}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold shadow-xs ${PHASE_BADGE[block.phase]}`}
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
                    <div className="mt-3 rounded-[18px] bg-white p-3.5 shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold text-[#141414]">
                          Setup Fitbit Exercise — Pixel Watch 4
                        </span>
                        <span className="font-mono text-[#66666E]">
                          Auto-Lap: {watchWorkout.watchSettings.autoLapKm} km •
                          Avviso passo ±
                          {watchWorkout.watchSettings.paceAlertBandSec}s/km
                        </span>
                      </div>
                      <ol className="mt-2 space-y-1.5">
                        {watchWorkout.blocks.map((block, bIdx) => (
                          <li
                            key={`${session.id}-wb-${bIdx}`}
                            className="rounded-xl bg-[#F5F5F0] px-3 py-2 text-[11px]"
                          >
                            <div className="font-bold text-[#141414]">
                              {bIdx + 1}.{" "}
                              {block.repetitions > 1
                                ? `Ripeti ${block.repetitions}x:`
                                : block.title}
                            </div>
                            <ul className="mt-1 space-y-0.5 pl-3 text-[#45454C]">
                              {block.steps.map((step, sIdx) => (
                                <li key={`${session.id}-wb-${bIdx}-s-${sIdx}`}>
                                  • {step.title}:{" "}
                                  {step.completionGoal.type === "DISTANCE_METERS"
                                    ? `${(step.completionGoal.value / 1000).toFixed(step.completionGoal.value % 1000 === 0 ? 1 : 2)} km`
                                    : `${Math.round(step.completionGoal.value / 60)} min`}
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
