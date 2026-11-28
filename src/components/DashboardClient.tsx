"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  CalendarCheck2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  HeartPulse,
  LayoutGrid,
  Link2,
  LogOut,
  RefreshCw,
  Smartphone,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import type {
  CalendarApproveResponse,
  DashboardDataResponse,
  DecisionGenerateResponse,
  DecisionSource,
  ProposedCalendarEvent,
} from "@/types/lifeos";
import { getTodayDateString, shiftDateString } from "@/lib/time";
import { BiometricsHistoryPanel } from "@/components/BiometricsHistoryPanel";
import { HeroVerdictCard } from "@/components/HeroVerdictCard";
import { NutritionFuelCard } from "@/components/NutritionFuelCard";
import { NutritionHistoryPanel } from "@/components/NutritionHistoryPanel";
import { OverviewKpiStrip } from "@/components/OverviewKpiStrip";
import { StickyApproveBar } from "@/components/StickyApproveBar";
import { TodosPanel } from "@/components/TodosPanel";
import { TrainingPlanPanel } from "@/components/TrainingPlanPanel";
import { UnifiedTimeline } from "@/components/UnifiedTimeline";
import { WorkoutsPanel } from "@/components/WorkoutsPanel";

type HubViewTab =
  | "all"
  | "plan"
  | "training"
  | "todos"
  | "workouts"
  | "biometrics"
  | "nutrition";

interface ToastBanner {
  type: "success" | "error" | "info";
  message: string;
}

const HEALTH_AUTOSYNC_KEY = "lifeos_last_health_autosync_ms";
const HEALTH_AUTOSYNC_INTERVAL_MS = 15 * 60 * 1000;

const VIEW_TABS: ReadonlyArray<{ id: HubViewTab; label: string }> = [
  { id: "all", label: "Tutto" },
  { id: "plan", label: "Piano & Agenda" },
  { id: "training", label: "Piano Corsa" },
  { id: "todos", label: "To-Do" },
  { id: "workouts", label: "Allenamenti" },
  { id: "biometrics", label: "Biometria" },
  { id: "nutrition", label: "Nutrizione" },
];

function formatItalianDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return dateStr;
  }
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(parsed);
}

function formatModelBadge(
  source: DecisionSource | null,
  modelUsed: string | null | undefined,
  activeModel: string
): string {
  if (source === "deterministic-fallback") {
    return "Motore Deterministico";
  }
  const raw = modelUsed || activeModel;
  if (!raw || raw.toLowerCase().includes("decider-v1.3")) {
    return "Decider V1.3";
  }
  if (raw.toLowerCase().includes("gemma-4-31b")) {
    return "Gemma 4 31B (OpenRouter)";
  }
  if (raw.toLowerCase().includes("gemma-4-26b")) {
    return "Gemma 4 26B (OpenRouter)";
  }
  if (raw.toLowerCase().includes("nemotron")) {
    return "Nemotron 3 Ultra (OpenRouter)";
  }
  return raw;
}

async function extractErrorMessage(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown; message?: unknown };
    if (typeof body.error === "string" && body.error.trim().length > 0) {
      return body.error;
    }
    if (typeof body.message === "string" && body.message.trim().length > 0) {
      return body.message;
    }
  } catch {
    // Non-JSON error body
  }
  return `${fallback} (HTTP ${response.status})`;
}

export function DashboardClient() {
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getTodayDateString()
  );
  const [data, setData] = useState<DashboardDataResponse | null>(null);
  const [proposedEvents, setProposedEvents] = useState<ProposedCalendarEvent[]>(
    []
  );
  const [activeTab, setActiveTab] = useState<HubViewTab>("all");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [isDisconnecting, setIsDisconnecting] = useState<boolean>(false);
  const [isAddingWater, setIsAddingWater] = useState<boolean>(false);
  const [isSyncingHealth, setIsSyncingHealth] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [banner, setBanner] = useState<ToastBanner | null>(null);

  const notify = useCallback(
    (type: ToastBanner["type"], message: string) => {
      setBanner({ type, message });
    },
    []
  );

  const fetchTodayData = useCallback(
    async (targetDate: string = selectedDate): Promise<DashboardDataResponse | null> => {
      setLoadError(null);
      try {
        const response = await fetch(
          `/api/decision/today?date=${encodeURIComponent(targetDate)}`,
          { cache: "no-store" }
        );
        if (!response.ok) {
          const message = await extractErrorMessage(
            response,
            "Impossibile caricare la dashboard"
          );
          throw new Error(message);
        }
        const payload = (await response.json()) as DashboardDataResponse;
        setData(payload);
        setProposedEvents(
          payload.planRecord?.plan.proposedCalendarEvents ?? []
        );
        return payload;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Errore di rete durante il caricamento.";
        setLoadError(message);
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [selectedDate]
  );

  const loadToday = useCallback(async (): Promise<void> => {
    await fetchTodayData(selectedDate);
  }, [fetchTodayData, selectedDate]);

  const handleSyncGoogleHealth = useCallback(
    async (days = 90) => {
      setIsSyncingHealth(true);
      setBanner(null);
      try {
        const response = await fetch("/api/sync/google-health", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ days }),
        });
        const body = (await response.json()) as {
          error?: string;
          syncedDays?: number;
          syncedWorkouts?: number;
          warnings?: string[];
        };
        if (!response.ok) {
          throw new Error(
            body.error || "Sincronizzazione Google Health fallita"
          );
        }
        const warnSuffix =
          body.warnings && body.warnings.length > 0
            ? ` (${body.warnings[0]})`
            : "";
        setBanner({
          type: body.warnings && body.warnings.length > 0 ? "info" : "success",
          message: `Google Health (${days}g): ${body.syncedDays ?? 0} giorni, ${body.syncedWorkouts ?? 0} allenamenti sincronizzati.${warnSuffix}`,
        });
        await loadToday();
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Errore durante la sincronizzazione Google Health.";
        setBanner({ type: "error", message });
      } finally {
        setIsSyncingHealth(false);
      }
    },
    [loadToday]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const calendarStatus = params.get("calendar");
    let justConnected = false;

    if (calendarStatus === "connected") {
      justConnected = true;
      setBanner({
        type: "success",
        message: "Account Google connesso con successo.",
      });
      window.history.replaceState({}, "", window.location.pathname);
    } else if (calendarStatus === "error") {
      const reason = params.get("reason");
      setBanner({
        type: "error",
        message: reason
          ? `Connessione a Google non riuscita (${reason}).`
          : "Errore durante la connessione a Google.",
      });
      window.history.replaceState({}, "", window.location.pathname);
    }

    void (async () => {
      const loaded = await fetchTodayData(selectedDate);
      if (justConnected && loaded?.googleHealthConnected) {
        await handleSyncGoogleHealth(90);
        return;
      }

      if (!justConnected && loaded?.googleHealthConnected) {
        try {
          const lastSyncRaw = window.sessionStorage.getItem(HEALTH_AUTOSYNC_KEY);
          const lastSyncMs = lastSyncRaw ? Number(lastSyncRaw) : 0;
          if (
            !Number.isFinite(lastSyncMs) ||
            Date.now() - lastSyncMs >= HEALTH_AUTOSYNC_INTERVAL_MS
          ) {
            window.sessionStorage.setItem(
              HEALTH_AUTOSYNC_KEY,
              String(Date.now())
            );
            const syncRes = await fetch("/api/sync/google-health", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ days: 14 }),
            });
            if (syncRes.ok) {
              const syncBody = (await syncRes.json()) as {
                syncedDays?: number;
                syncedWorkouts?: number;
              };
              if (
                (syncBody.syncedDays ?? 0) > 0 ||
                (syncBody.syncedWorkouts ?? 0) > 0
              ) {
                await fetchTodayData(selectedDate);
              }
            }
          }
        } catch {
          // Silent background auto-sync failure
        }
      }
    })();
  }, [fetchTodayData, handleSyncGoogleHealth, selectedDate]);

  const isGoogleHealthConnected = data?.googleHealthConnected ?? false;

  useEffect(() => {
    if (!isGoogleHealthConnected) {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== "visible") {
        return;
      }

      void (async () => {
        try {
          window.sessionStorage.setItem(
            HEALTH_AUTOSYNC_KEY,
            String(Date.now())
          );
          const syncRes = await fetch("/api/sync/google-health", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ days: 7 }),
          });
          if (syncRes.ok) {
            const syncBody = (await syncRes.json()) as {
              syncedDays?: number;
              syncedWorkouts?: number;
            };
            if (
              (syncBody.syncedDays ?? 0) > 0 ||
              (syncBody.syncedWorkouts ?? 0) > 0
            ) {
              await fetchTodayData(selectedDate);
            }
          }
        } catch {
          // Silent background periodic sync failure
        }
      })();
    }, HEALTH_AUTOSYNC_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [fetchTodayData, isGoogleHealthConnected, selectedDate]);

  const handleGeneratePlan = useCallback(async () => {
    setIsGenerating(true);
    setBanner(null);
    try {
      const response = await fetch("/api/decision/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data?.date ? { date: data.date } : {}),
      });
      if (!response.ok) {
        const message = await extractErrorMessage(
          response,
          "Impossibile generare il piano di oggi"
        );
        throw new Error(message);
      }
      const result = (await response.json()) as DecisionGenerateResponse;

      setData((prev) =>
        prev
          ? {
              ...prev,
              date: result.date,
              planRecord: {
                stateVector: result.stateVector,
                plan: result.plan,
                modelUsed: result.modelUsed,
                source: result.source,
                approvedOnCalendar: result.approvedOnCalendar,
                createdAt: new Date().toISOString(),
              },
            }
          : prev
      );
      setProposedEvents(result.plan.proposedCalendarEvents);
      setBanner({
        type: result.source === "deterministic-fallback" ? "info" : "success",
        message:
          result.source === "deterministic-fallback"
            ? "Piano ricalcolato in modalità deterministica di fallback."
            : "Piano giornaliero ricalcolato con Decider V1.3.",
      });
      await loadToday();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Errore durante la generazione del piano.";
      setBanner({ type: "error", message });
    } finally {
      setIsGenerating(false);
    }
  }, [data?.date, loadToday]);

  const handleRemoveProposed = useCallback((index: number) => {
    setProposedEvents((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleQuickAddWater = useCallback(
    async (ml: number) => {
      if (!data) return;
      setIsAddingWater(true);
      try {
        const response = await fetch("/api/logs/nutrition", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: data.date,
            mode: "add",
            caloriesKcal: 0,
            carbsG: 0,
            proteinG: 0,
            fatG: 0,
            waterMl: ml,
            updateLastMeal: false,
          }),
        });
        if (!response.ok) {
          const msg = await extractErrorMessage(
            response,
            "Errore aggiornamento idratazione"
          );
          throw new Error(msg);
        }
        notify("success", `+${ml} ml d'acqua registrati.`);
        await loadToday();
      } catch (err) {
        notify(
          "error",
          err instanceof Error
            ? err.message
            : "Errore durante l'aggiunta d'acqua."
        );
      } finally {
        setIsAddingWater(false);
      }
    },
    [data, loadToday, notify]
  );

  const handleApproveCalendar = useCallback(async () => {
    if (!data) return;
    setIsApproving(true);
    setBanner(null);
    try {
      const response = await fetch("/api/calendar/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: data.date,
          events: proposedEvents,
        }),
      });
      if (!response.ok) {
        const message = await extractErrorMessage(
          response,
          "Sincronizzazione Google Calendar fallita"
        );
        throw new Error(message);
      }
      const result = (await response.json()) as CalendarApproveResponse;
      setData((prev) =>
        prev && prev.planRecord
          ? {
              ...prev,
              planRecord: {
                ...prev.planRecord,
                approvedOnCalendar: result.approvedOnCalendar,
              },
            }
          : prev
      );
      setBanner({
        type: "success",
        message: `${result.insertedCount} ${
          result.insertedCount === 1
            ? "blocco sincronizzato"
            : "blocchi sincronizzati"
        } su Google Calendar.`,
      });
      await loadToday();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Errore durante la sincronizzazione su Google Calendar.";
      setBanner({ type: "error", message });
    } finally {
      setIsApproving(false);
    }
  }, [data, loadToday, proposedEvents]);

  const handleDisconnectCalendar = useCallback(async () => {
    setIsDisconnecting(true);
    setBanner(null);
    try {
      const response = await fetch("/api/auth/google/disconnect", {
        method: "POST",
      });
      if (!response.ok) {
        const message = await extractErrorMessage(
          response,
          "Disconnessione non riuscita"
        );
        throw new Error(message);
      }
      setBanner({
        type: "info",
        message: "Google Calendar disconnesso.",
      });
      await loadToday();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Errore durante la disconnessione da Google Calendar.";
      setBanner({ type: "error", message });
    } finally {
      setIsDisconnecting(false);
    }
  }, [loadToday]);

  const todayStr = getTodayDateString();
  const displayDate = formatItalianDate(data?.date ?? selectedDate);
  const modelBadge = formatModelBadge(
    data?.planRecord?.source ?? null,
    data?.planRecord?.modelUsed,
    data?.activeModel ?? "perplexity/decider-v1.3:free"
  );

  const handleChangeDate = (nextDate: string) => {
    setIsLoading(true);
    setSelectedDate(nextDate);
  };

  const renderPlanHeroOrPrompt = () => {
    if (!data) return null;

    if (!data.hasBiometrics) {
      return (
        <section className="rounded-2xl border border-zinc-800 bg-[#18181B] p-6 shadow-xl">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Smartphone className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-bold tracking-tight text-zinc-50">
            Sincronizza o inserisci i dati biometrici di oggi
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">
            LifeOS non ha ancora ricevuto i dati di sonno, frequenza cardiaca a
            riposo e carico per{" "}
            <span className="font-mono text-zinc-100">{data.date}</span>. Puoi
            inviarli da Health Connect, eseguire il seed oppure aggiornarli dal
            pannello Biometria qui sotto.
          </p>

          <div className="mt-4 space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 text-xs text-zinc-300">
            <div className="flex items-start gap-2.5">
              <Smartphone
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold text-zinc-100">
                  1. Da Android Health Connect / Tasker / Automate
                </p>
                <p className="mt-0.5 text-zinc-400">
                  Invia un payload JSON autenticato a{" "}
                  <code className="font-mono text-emerald-300">
                    POST /api/sync/health
                  </code>{" "}
                  con header{" "}
                  <code className="font-mono text-zinc-200">
                    Authorization: Bearer &lt;HEALTH_SYNC_API_KEY&gt;
                  </code>
                  .
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 border-t border-zinc-800/80 pt-3">
              <Terminal
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold text-zinc-100">
                  2. Seed locale di test (28 giorni di storico)
                </p>
                <p className="mt-0.5 text-zinc-400">
                  Esegui{" "}
                  <code className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-amber-300">
                    npm run seed:health
                  </code>{" "}
                  per popolare biometrica, allenamenti e nutrizione di prova.
                </p>
              </div>
            </div>
          </div>
        </section>
      );
    }

    if (data.planRecord === null) {
      return (
        <section className="rounded-2xl border border-emerald-500/30 bg-[#18181B] p-6 shadow-xl">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-300">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-bold tracking-tight text-zinc-50">
            Biometria pronta — Genera il piano di oggi
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">
            I dati di recupero e nutrizione per{" "}
            <span className="font-mono text-zinc-100">{data.date}</span> sono
            disponibili. Avvia il motore decisionale per calcolare Readiness,
            ACWR, meteo a Milano e finestra migliore in agenda.
          </p>

          <button
            type="button"
            onClick={() => void handleGeneratePlan()}
            disabled={isGenerating}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-zinc-950 shadow-lg shadow-emerald-950/40 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 ${isGenerating ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>
              {isGenerating
                ? "Generazione Piano in corso…"
                : "Genera Piano di Oggi"}
            </span>
          </button>
        </section>
      );
    }

    return (
      <HeroVerdictCard
        verdictColor={data.planRecord.plan.verdictColor}
        runDecision={data.planRecord.plan.runDecision}
        readinessScore={data.planRecord.stateVector.readinessScore}
        acwr={data.planRecord.stateVector.acwr}
        candidateSlots={data.planRecord.stateVector.candidateSlots}
        weatherSummary={data.planRecord.stateVector.weatherSummary}
      />
    );
  };

  return (
    <div className="min-h-dvh bg-[#09090B] text-zinc-50 pt-safe">
      <div className="mx-auto w-full max-w-5xl px-4 pt-5 pb-sticky-bar">
        {/* Header */}
        <header className="space-y-3 border-b border-zinc-800/70 pb-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="font-mono text-xs font-bold tracking-widest text-emerald-400 uppercase">
                  LifeOS · Hub Personale
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold capitalize tracking-tight text-zinc-50 sm:text-2xl">
                  {displayDate}
                </h1>
                <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#18181B] p-0.5">
                  <button
                    type="button"
                    onClick={() => handleChangeDate(shiftDateString(selectedDate, -1))}
                    aria-label="Giorno precedente"
                    title="Giorno precedente"
                    className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  {selectedDate !== todayStr && (
                    <button
                      type="button"
                      onClick={() => handleChangeDate(todayStr)}
                      className="rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 transition hover:bg-zinc-800"
                    >
                      Oggi
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleChangeDate(shiftDateString(selectedDate, 1))}
                    aria-label="Giorno successivo"
                    title="Giorno successivo"
                    className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                  >
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGeneratePlan()}
              disabled={isLoading || isGenerating || data?.hasBiometrics === false}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-[#18181B] px-3 py-2 text-xs font-semibold text-zinc-100 transition hover:border-emerald-500/50 hover:bg-zinc-900 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-emerald-400 ${
                  isGenerating ? "animate-spin" : ""
                }`}
                aria-hidden="true"
              />
              <span>{isGenerating ? "Calcolo…" : "Ricalcola Piano"}</span>
            </button>
          </div>

          {/* Status Pills + Hub Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {data?.calendarConnected ? (
                <div className="inline-flex items-center overflow-hidden rounded-full border border-emerald-500/35 bg-emerald-500/10 text-xs">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 font-medium text-emerald-300">
                    <CalendarCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Calendar Connesso</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDisconnectCalendar()}
                    disabled={isDisconnecting}
                    title="Disconnetti Google Calendar"
                    aria-label="Disconnetti Google Calendar"
                    className="border-l border-emerald-500/25 px-2 py-1 text-emerald-200/75 transition hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-50"
                  >
                    <LogOut className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <a
                  href="/api/auth/google"
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Connetti Google (Calendar + Tasks)</span>
                </a>
              )}

              {data?.googleHealthConnected ? (
                <button
                  type="button"
                  onClick={() => void handleSyncGoogleHealth(90)}
                  disabled={isSyncingHealth}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
                >
                  <HeartPulse
                    className={`h-3.5 w-3.5 text-rose-400 ${
                      isSyncingHealth ? "animate-pulse" : ""
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {isSyncingHealth
                      ? "Importo storico…"
                      : "Importa Storico Health (90g)"}
                  </span>
                </button>
              ) : (
                <a
                  href="/api/auth/google?scope=health"
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-[#18181B] px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-rose-500/40 hover:text-rose-200"
                >
                  <HeartPulse
                    className="h-3.5 w-3.5 text-rose-400"
                    aria-hidden="true"
                  />
                  <span>Collega Google Health</span>
                </a>
              )}

              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-[#18181B] px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-300">
                <Cpu className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                <span>{modelBadge}</span>
              </span>
            </div>

            <nav
              aria-label="Filtra sezioni dashboard"
              className="flex flex-wrap items-center gap-1 rounded-xl border border-zinc-800 bg-[#18181B] p-1"
            >
              <LayoutGrid
                className="mx-1.5 h-3.5 w-3.5 text-zinc-500"
                aria-hidden="true"
              />
              {VIEW_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    activeTab === tab.id
                      ? "bg-emerald-500 text-zinc-950"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>
        </header>

        {/* Feedback Toast / Banner */}
        {banner && (
          <div
            role="status"
            className={`mt-4 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-xs font-medium ${
              banner.type === "success"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                : banner.type === "error"
                  ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                  : "border-amber-500/35 bg-amber-500/10 text-amber-200"
            }`}
          >
            <div className="flex items-start gap-2">
              {banner.type === "success" ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <AlertCircle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    banner.type === "error" ? "text-rose-400" : "text-amber-400"
                  }`}
                  aria-hidden="true"
                />
              )}
              <span>{banner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Chiudi notifica"
              className="rounded p-0.5 opacity-70 transition hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Main Hub Content */}
        <main className="mt-5 space-y-4">
          {isLoading ? (
            <div className="space-y-4" aria-busy="true" aria-label="Caricamento">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="h-24 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B]" />
                <div className="h-24 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B]" />
                <div className="h-24 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B]" />
                <div className="h-24 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B]" />
              </div>
              <div className="grid gap-4 lg:grid-cols-12">
                <div className="h-64 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B] lg:col-span-7" />
                <div className="h-64 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B] lg:col-span-5" />
              </div>
            </div>
          ) : loadError ? (
            <section className="rounded-2xl border border-rose-500/35 bg-[#18181B] p-6 text-center">
              <AlertCircle
                className="mx-auto h-8 w-8 text-rose-400"
                aria-hidden="true"
              />
              <h2 className="mt-3 text-base font-bold text-zinc-100">
                Errore di caricamento
              </h2>
              <p className="mt-1 text-xs text-zinc-400">{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setIsLoading(true);
                  void loadToday();
                }}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-zinc-100 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-white"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Riprova</span>
              </button>
            </section>
          ) : data ? (
            <>
              <OverviewKpiStrip
                date={data.date}
                todayBiometrics={data.todayBiometrics}
                todayNutrition={data.todayNutrition}
                biometricsHistory={data.biometricsHistory}
                workoutsHistory={data.workoutsHistory}
                isAddingWater={isAddingWater}
                onQuickAddWater={(ml) => void handleQuickAddWater(ml)}
              />

              {activeTab === "all" && (
                <div className="grid items-start gap-4 lg:grid-cols-12">
                  <div className="space-y-4 lg:col-span-7">
                    {renderPlanHeroOrPrompt()}

                    <UnifiedTimeline
                      existingCalendarEvents={data.existingCalendarEvents}
                      proposedEvents={proposedEvents}
                      icalFeeds={data.icalFeeds}
                      approvedOnCalendar={
                        data.planRecord?.approvedOnCalendar ?? false
                      }
                      calendarConnected={data.calendarConnected}
                      onRemoveProposed={handleRemoveProposed}
                      onRefresh={loadToday}
                      onNotify={notify}
                    />

                    <TrainingPlanPanel
                      defaultDate={data.date}
                      activePlan={data.activeTrainingPlan}
                      sessions={data.trainingPlanSessions}
                      onRefresh={loadToday}
                      onNotify={notify}
                    />

                    <WorkoutsPanel
                      defaultDate={data.date}
                      workouts={data.workoutsHistory}
                      onRefresh={loadToday}
                      onNotify={notify}
                    />
                  </div>

                  <div className="space-y-4 lg:col-span-5">
                    <TodosPanel
                      defaultDate={data.date}
                      todos={data.todos}
                      googleTasks={data.googleTasks}
                      googleTasksConnected={data.googleTasksConnected}
                      googleTasksErrorHint={data.googleTasksErrorHint}
                      onRefresh={loadToday}
                      onNotify={notify}
                    />

                    {data.planRecord && (
                      <NutritionFuelCard
                        nutritionBalance={
                          data.planRecord.stateVector.nutritionBalance
                        }
                        nutritionPlan={data.planRecord.plan.nutritionPlan}
                        digestiveLockUntil={
                          data.planRecord.stateVector.digestiveLockUntil
                        }
                      />
                    )}

                    <NutritionHistoryPanel
                      defaultDate={data.date}
                      todayNutrition={data.todayNutrition}
                      history={data.nutritionHistory}
                      isAddingWater={isAddingWater}
                      onQuickAddWater={(ml) => void handleQuickAddWater(ml)}
                      onRefresh={loadToday}
                      onNotify={notify}
                    />

                    <BiometricsHistoryPanel
                      defaultDate={data.date}
                      todayBiometrics={data.todayBiometrics}
                      history={data.biometricsHistory}
                      onRefresh={loadToday}
                      onNotify={notify}
                    />
                  </div>
                </div>
              )}

              {activeTab === "plan" && (
                <div className="space-y-4">
                  {renderPlanHeroOrPrompt()}
                  <UnifiedTimeline
                    existingCalendarEvents={data.existingCalendarEvents}
                    proposedEvents={proposedEvents}
                    icalFeeds={data.icalFeeds}
                    approvedOnCalendar={
                      data.planRecord?.approvedOnCalendar ?? false
                    }
                    calendarConnected={data.calendarConnected}
                    onRemoveProposed={handleRemoveProposed}
                    onRefresh={loadToday}
                    onNotify={notify}
                  />
                </div>
              )}

              {activeTab === "training" && (
                <TrainingPlanPanel
                  defaultDate={data.date}
                  activePlan={data.activeTrainingPlan}
                  sessions={data.trainingPlanSessions}
                  onRefresh={loadToday}
                  onNotify={notify}
                />
              )}

              {activeTab === "todos" && (
                <TodosPanel
                  defaultDate={data.date}
                  todos={data.todos}
                  googleTasks={data.googleTasks}
                  googleTasksConnected={data.googleTasksConnected}
                  googleTasksErrorHint={data.googleTasksErrorHint}
                  onRefresh={loadToday}
                  onNotify={notify}
                />
              )}

              {activeTab === "workouts" && (
                <WorkoutsPanel
                  defaultDate={data.date}
                  workouts={data.workoutsHistory}
                  onRefresh={loadToday}
                  onNotify={notify}
                />
              )}

              {activeTab === "biometrics" && (
                <BiometricsHistoryPanel
                  defaultDate={data.date}
                  todayBiometrics={data.todayBiometrics}
                  history={data.biometricsHistory}
                  onRefresh={loadToday}
                  onNotify={notify}
                />
              )}

              {activeTab === "nutrition" && (
                <div className="space-y-4">
                  {data.planRecord && (
                    <NutritionFuelCard
                      nutritionBalance={
                        data.planRecord.stateVector.nutritionBalance
                      }
                      nutritionPlan={data.planRecord.plan.nutritionPlan}
                      digestiveLockUntil={
                        data.planRecord.stateVector.digestiveLockUntil
                      }
                    />
                  )}
                  <NutritionHistoryPanel
                    defaultDate={data.date}
                    todayNutrition={data.todayNutrition}
                    history={data.nutritionHistory}
                    isAddingWater={isAddingWater}
                    onQuickAddWater={(ml) => void handleQuickAddWater(ml)}
                    onRefresh={loadToday}
                    onNotify={notify}
                  />
                </div>
              )}
            </>
          ) : null}
        </main>
      </div>

      {data && data.planRecord && (
        <StickyApproveBar
          calendarConnected={data.calendarConnected}
          approvedOnCalendar={data.planRecord.approvedOnCalendar}
          isApproving={isApproving}
          proposedCount={proposedEvents.length}
          onApprove={() => void handleApproveCalendar()}
        />
      )}
    </div>
  );
}
