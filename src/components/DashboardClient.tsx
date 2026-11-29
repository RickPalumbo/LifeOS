"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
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
import { ConnectionsPanel } from "@/components/ConnectionsPanel";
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
  | "nutrition"
  | "connections";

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
  { id: "connections", label: "Connessioni" },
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
    return "Gemma 4 31B";
  }
  if (raw.toLowerCase().includes("gemma-4-26b")) {
    return "Gemma 4 26B";
  }
  if (raw.toLowerCase().includes("nemotron")) {
    return "Nemotron 3 Ultra";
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
  const [showConnectionsDrawer, setShowConnectionsDrawer] =
    useState<boolean>(false);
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
    async (
      targetDate: string = selectedDate
    ): Promise<DashboardDataResponse | null> => {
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

  const handleDisconnectGoogle = useCallback(async () => {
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
      try {
        window.sessionStorage.removeItem(HEALTH_AUTOSYNC_KEY);
      } catch {
        // Ignore storage restrictions
      }
      setBanner({
        type: "info",
        message: "Account Google (Calendar, Tasks e Health) scollegato.",
      });
      await loadToday();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Errore durante la disconnessione da Google.";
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

  const connectedServicesCount = data
    ? Number(data.calendarConnected) +
      Number(data.googleTasksConnected) +
      Number(data.googleHealthConnected)
    : 0;
  const anyGoogleConnected = connectedServicesCount > 0;

  const handleChangeDate = (nextDate: string) => {
    setIsLoading(true);
    setSelectedDate(nextDate);
  };

  const renderPlanHeroOrPrompt = () => {
    if (!data) return null;

    if (!data.hasBiometrics) {
      return (
        <section className="rounded-[28px] border border-black/[0.06] bg-white p-6 shadow-[0_8px_28px_rgba(20,20,20,0.04)]">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#CBEAD3] text-[#14532D]">
            <Smartphone className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-bold tracking-tight text-[#141414]">
            Sincronizza o inserisci i dati biometrici di oggi
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#55555C]">
            LifeOS non ha ancora ricevuto i dati di sonno, RHR e carico per{" "}
            <span className="font-mono font-semibold text-[#141414]">
              {data.date}
            </span>
            . Collegati da <strong>Connessioni</strong> oppure invia da Health
            Connect / Biometria.
          </p>

          <div className="mt-4 space-y-2.5 rounded-[20px] bg-[#F5F5F0] p-4 text-xs text-[#45454C]">
            <div className="flex items-start gap-2.5">
              <Smartphone
                className="mt-0.5 h-4 w-4 shrink-0 text-[#14532D]"
                aria-hidden="true"
              />
              <div>
                <p className="font-bold text-[#141414]">
                  1. Da Google Health / Android Health Connect
                </p>
                <p className="mt-0.5 text-[#66666E]">
                  Webhook diretto{" "}
                  <code className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-[#141414]">
                    POST /api/sync/health
                  </code>{" "}
                  con Bearer <code className="font-mono">HEALTH_SYNC_API_KEY</code>.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 border-t border-black/[0.06] pt-2.5">
              <Terminal
                className="mt-0.5 h-4 w-4 shrink-0 text-[#854D0E]"
                aria-hidden="true"
              />
              <div>
                <p className="font-bold text-[#141414]">
                  2. Seed locale di test (opzionale)
                </p>
                <p className="mt-0.5 text-[#66666E]">
                  Esegui{" "}
                  <code className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-[#854D0E]">
                    npm run seed:health
                  </code>{" "}
                  per popolare 28 giorni di dati dimostrativi.
                </p>
              </div>
            </div>
          </div>
        </section>
      );
    }

    if (data.planRecord === null) {
      return (
        <section className="rounded-[28px] bg-[#DCF2E2] p-6 shadow-[0_8px_28px_rgba(20,20,20,0.04)]">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#14532D] shadow-xs">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-bold tracking-tight text-[#141414]">
            Biometria pronta — Genera il piano di oggi
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#2C4735]">
            I dati di recupero e nutrizione per{" "}
            <span className="font-mono font-bold text-[#141414]">
              {data.date}
            </span>{" "}
            sono pronti. Calcola Readiness, ACWR, meteo a Milano e la finestra
            migliore in agenda.
          </p>

          <button
            type="button"
            onClick={() => void handleGeneratePlan()}
            disabled={isGenerating}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#2A2A2E] disabled:cursor-not-allowed disabled:opacity-60"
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
    <div className="min-h-dvh bg-[#F5F5F0] text-[#141414] pt-safe">
      <div className="mx-auto w-full max-w-5xl px-4 pt-5 pb-sticky-bar">
        {/* Clean Airy Light Header */}
        <header className="space-y-4 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#111111] text-white shadow-xs">
                <Activity className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-bold tracking-widest text-[#66666E] uppercase">
                    LifeOS · Health &amp; Running OS
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold capitalize tracking-tight text-[#141414] sm:text-2xl">
                    {displayDate}
                  </h1>
                  <div className="inline-flex items-center gap-0.5 rounded-full border border-black/[0.06] bg-white p-0.5 shadow-xs">
                    <button
                      type="button"
                      onClick={() =>
                        handleChangeDate(shiftDateString(selectedDate, -1))
                      }
                      aria-label="Giorno precedente"
                      title="Giorno precedente"
                      className="rounded-full p-1.5 text-[#55555C] transition hover:bg-[#F5F5F0] hover:text-[#141414]"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    {selectedDate !== todayStr && (
                      <button
                        type="button"
                        onClick={() => handleChangeDate(todayStr)}
                        className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#14532D] transition hover:bg-[#CBEAD3]"
                      >
                        Oggi
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleChangeDate(shiftDateString(selectedDate, 1))
                      }
                      aria-label="Giorno successivo"
                      title="Giorno successivo"
                      className="rounded-full p-1.5 text-[#55555C] transition hover:bg-[#F5F5F0] hover:text-[#141414]"
                    >
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowConnectionsDrawer((v) => !v)}
                className="inline-flex items-center gap-2 rounded-full border border-black/[0.07] bg-white px-3.5 py-2 text-xs font-bold text-[#141414] shadow-xs transition hover:bg-[#EAEAE3]"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    connectedServicesCount === 3
                      ? "bg-[#16A34A]"
                      : anyGoogleConnected
                        ? "bg-[#D97706]"
                        : "bg-[#9CA3AF]"
                  }`}
                />
                <Link2 className="h-3.5 w-3.5 text-[#55555C]" aria-hidden="true" />
                <span>Connessioni ({connectedServicesCount}/3)</span>
              </button>

              {anyGoogleConnected && (
                <button
                  type="button"
                  onClick={() => void handleDisconnectGoogle()}
                  disabled={isDisconnecting}
                  title="Scollega Account Google (Calendar, Tasks e Health)"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#FCE3E5] px-3.5 py-2 text-xs font-bold text-[#9F2432] transition hover:bg-[#F8D0D4] disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isDisconnecting ? "Scollego…" : "Scollega"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleGeneratePlan()}
                disabled={
                  isLoading || isGenerating || data?.hasBiometrics === false
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#2A2A2E] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isGenerating ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{isGenerating ? "Calcolo…" : "Ricalcola Piano"}</span>
              </button>
            </div>
          </div>

          {/* Navigation Pill Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <nav
              aria-label="Filtra sezioni dashboard"
              className="flex flex-wrap items-center gap-1 rounded-full border border-black/[0.06] bg-white p-1.5 shadow-xs"
            >
              <LayoutGrid
                className="mx-1.5 h-3.5 w-3.5 text-[#76767E]"
                aria-hidden="true"
              />
              {VIEW_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    activeTab === tab.id
                      ? "bg-[#111111] text-white"
                      : "text-[#66666E] hover:bg-[#F5F5F0] hover:text-[#141414]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.06] bg-white px-3 py-1 font-mono text-[11px] font-semibold text-[#55555C] shadow-xs">
              <Cpu className="h-3 w-3 text-[#16A34A]" aria-hidden="true" />
              <span>{modelBadge}</span>
            </span>
          </div>
        </header>

        {/* Expandable Unified Connections Drawer */}
        {data && showConnectionsDrawer && activeTab !== "connections" && (
          <div className="mb-4">
            <ConnectionsPanel
              calendarConnected={data.calendarConnected}
              googleTasksConnected={data.googleTasksConnected}
              googleTasksErrorHint={data.googleTasksErrorHint}
              googleHealthConnected={data.googleHealthConnected}
              hasBiometrics={data.hasBiometrics}
              isSyncingHealth={isSyncingHealth}
              isDisconnecting={isDisconnecting}
              onSyncHealth={(days) => void handleSyncGoogleHealth(days)}
              onDisconnectGoogle={() => void handleDisconnectGoogle()}
            />
          </div>
        )}

        {/* Feedback Toast / Banner */}
        {banner && (
          <div
            role="status"
            className={`mb-4 flex items-start justify-between gap-3 rounded-[20px] px-4 py-3 text-xs font-semibold shadow-xs ${
              banner.type === "success"
                ? "bg-[#DCF2E2] text-[#14532D]"
                : banner.type === "error"
                  ? "bg-[#FCE3E5] text-[#9F2432]"
                  : "bg-[#CBE5F5] text-[#1E3A5F]"
            }`}
          >
            <div className="flex items-start gap-2">
              {banner.type === "success" ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              )}
              <span>{banner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Chiudi notifica"
              className="rounded-full p-0.5 opacity-70 transition hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Main Hub Content */}
        <main className="space-y-4">
          {isLoading ? (
            <div className="space-y-4" aria-busy="true" aria-label="Caricamento">
              <div className="h-32 animate-pulse rounded-[28px] bg-[#E8E8E0]" />
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="h-44 animate-pulse rounded-[28px] bg-[#E8E8E0]" />
                <div className="h-44 animate-pulse rounded-[28px] bg-[#E8E8E0]" />
              </div>
              <div className="h-24 animate-pulse rounded-[28px] bg-[#E8E8E0]" />
            </div>
          ) : loadError ? (
            <section className="rounded-[28px] bg-[#FCE3E5] p-6 text-center text-[#9F2432]">
              <AlertCircle
                className="mx-auto h-8 w-8"
                aria-hidden="true"
              />
              <h2 className="mt-3 text-base font-bold">
                Errore di caricamento
              </h2>
              <p className="mt-1 text-xs">{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setIsLoading(true);
                  void loadToday();
                }}
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#111111] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#2A2A2E]"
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

              {activeTab === "connections" && (
                <ConnectionsPanel
                  calendarConnected={data.calendarConnected}
                  googleTasksConnected={data.googleTasksConnected}
                  googleTasksErrorHint={data.googleTasksErrorHint}
                  googleHealthConnected={data.googleHealthConnected}
                  hasBiometrics={data.hasBiometrics}
                  isSyncingHealth={isSyncingHealth}
                  isDisconnecting={isDisconnecting}
                  onSyncHealth={(days) => void handleSyncGoogleHealth(days)}
                  onDisconnectGoogle={() => void handleDisconnectGoogle()}
                />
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
