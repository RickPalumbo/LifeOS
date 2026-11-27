"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  CalendarCheck2,
  CheckCircle2,
  Cpu,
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
import { getTodayDateString } from "@/lib/time";
import { HeroVerdictCard } from "@/components/HeroVerdictCard";
import { NutritionFuelCard } from "@/components/NutritionFuelCard";
import { UnifiedTimeline } from "@/components/UnifiedTimeline";
import { StickyApproveBar } from "@/components/StickyApproveBar";

interface ToastBanner {
  type: "success" | "error" | "info";
  message: string;
}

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
    return "Decider V1.3 · Fallback";
  }
  const raw = modelUsed || activeModel;
  if (!raw || raw.toLowerCase().includes("decider-v1.3")) {
    return "Decider V1.3";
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
  const [data, setData] = useState<DashboardDataResponse | null>(null);
  const [proposedEvents, setProposedEvents] = useState<ProposedCalendarEvent[]>(
    []
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [isDisconnecting, setIsDisconnecting] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [banner, setBanner] = useState<ToastBanner | null>(null);

  const loadToday = useCallback(async () => {
    setLoadError(null);
    try {
      const response = await fetch("/api/decision/today", {
        cache: "no-store",
      });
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
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Errore di rete durante il caricamento.";
      setLoadError(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const calendarStatus = params.get("calendar");
    if (calendarStatus === "connected") {
      setBanner({
        type: "success",
        message: "Google Calendar connesso con successo.",
      });
      window.history.replaceState({}, "", window.location.pathname);
    } else if (calendarStatus === "error") {
      const reason = params.get("reason");
      setBanner({
        type: "error",
        message: reason
          ? `Connessione a Google Calendar non riuscita (${reason}).`
          : "Errore durante la connessione a Google Calendar.",
      });
      window.history.replaceState({}, "", window.location.pathname);
    }

    void loadToday();
  }, [loadToday]);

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
          result.insertedCount === 1 ? "blocco sincronizzato" : "blocchi sincronizzati"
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

  const displayDate = formatItalianDate(data?.date ?? getTodayDateString());
  const modelBadge = formatModelBadge(
    data?.planRecord?.source ?? null,
    data?.planRecord?.modelUsed,
    data?.activeModel ?? "perplexity/decider-v1.3:free"
  );

  return (
    <div className="min-h-dvh bg-[#09090B] text-zinc-50 pt-safe">
      <div className="mx-auto w-full max-w-2xl px-4 pt-5 pb-sticky-bar">
        {/* Header */}
        <header className="space-y-3 border-b border-zinc-800/70 pb-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="font-mono text-xs font-bold tracking-widest text-emerald-400 uppercase">
                  LifeOS
                </span>
              </div>
              <h1 className="mt-1 text-xl font-bold capitalize tracking-tight text-zinc-50 sm:text-2xl">
                {displayDate}
              </h1>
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

          {/* Status Pills Row */}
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
                <span>Connetti Calendar</span>
              </a>
            )}

            <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-[#18181B] px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-300">
              <Cpu className="h-3 w-3 text-emerald-400" aria-hidden="true" />
              <span>{modelBadge}</span>
            </span>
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

        {/* Main Content */}
        <main className="mt-5 space-y-4">
          {isLoading ? (
            <div className="space-y-4" aria-busy="true" aria-label="Caricamento">
              <div className="h-60 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B]" />
              <div className="h-52 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B]" />
              <div className="h-44 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#18181B]" />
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
          ) : data && !data.hasBiometrics ? (
            <section className="rounded-2xl border border-zinc-800 bg-[#18181B] p-6 shadow-xl">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                <Smartphone className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-lg font-bold tracking-tight text-zinc-50">
                Sincronizza i dati biometrici di oggi
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">
                LifeOS non ha ancora ricevuto i dati di sonno, frequenza
                cardiaca a riposo e carico da Android Health Connect per{" "}
                <span className="font-mono text-zinc-100">{data.date}</span>.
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
                      per popolare biometrica e nutrizione di prova.
                    </p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsLoading(true);
                  void loadToday();
                }}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs font-bold text-zinc-100 transition hover:border-emerald-500/40 hover:bg-zinc-800"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ricontrolla Sincronizzazione</span>
              </button>
            </section>
          ) : data && data.planRecord === null ? (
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
                disponibili. Avvia il motore decisionale per calcolare
                Readiness, ACWR, meteo a Milano e finestra migliore in agenda.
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
          ) : data && data.planRecord ? (
            <>
              <HeroVerdictCard
                verdictColor={data.planRecord.plan.verdictColor}
                runDecision={data.planRecord.plan.runDecision}
                readinessScore={data.planRecord.stateVector.readinessScore}
                acwr={data.planRecord.stateVector.acwr}
                candidateSlots={data.planRecord.stateVector.candidateSlots}
                weatherSummary={data.planRecord.stateVector.weatherSummary}
              />

              <NutritionFuelCard
                nutritionBalance={data.planRecord.stateVector.nutritionBalance}
                nutritionPlan={data.planRecord.plan.nutritionPlan}
                digestiveLockUntil={
                  data.planRecord.stateVector.digestiveLockUntil
                }
              />

              <UnifiedTimeline
                existingCalendarEvents={data.existingCalendarEvents}
                proposedEvents={proposedEvents}
                approvedOnCalendar={data.planRecord.approvedOnCalendar}
                calendarConnected={data.calendarConnected}
                onRemoveProposed={handleRemoveProposed}
              />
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
