"use client";

import { useState, type FormEvent } from "react";
import {
  Calendar,
  CheckCircle2,
  Link2,
  Loader2,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  CalendarEventSummary,
  IcalFeedRow,
  ProposedCalendarEvent,
  ProposedEventCategory,
} from "@/types/lifeos";
import { formatTimeHHMM } from "@/lib/time";

interface UnifiedTimelineProps {
  existingCalendarEvents: CalendarEventSummary[];
  proposedEvents: ProposedCalendarEvent[];
  icalFeeds: IcalFeedRow[];
  approvedOnCalendar: boolean;
  calendarConnected: boolean;
  onRemoveProposed: (index: number) => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

type TimelineItem =
  | {
      kind: "existing";
      key: string;
      startMs: number;
      event: CalendarEventSummary;
    }
  | {
      kind: "proposed";
      key: string;
      startMs: number;
      proposedIndex: number;
      event: ProposedCalendarEvent;
    };

const CATEGORY_STYLES: Record<
  ProposedEventCategory,
  {
    card: string;
    pill: string;
    time: string;
  }
> = {
  RUN: {
    card: "border-dashed border-emerald-500/55 bg-emerald-500/6",
    pill: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    time: "text-emerald-300",
  },
  MEAL: {
    card: "border-dashed border-amber-500/55 bg-amber-500/6",
    pill: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    time: "text-amber-300",
  },
  RECOVERY: {
    card: "border-dashed border-sky-500/55 bg-sky-500/6",
    pill: "border-sky-500/40 bg-sky-500/15 text-sky-300",
    time: "text-sky-300",
  },
};

function toMs(iso: string): number {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function UnifiedTimeline({
  existingCalendarEvents,
  proposedEvents,
  icalFeeds,
  approvedOnCalendar,
  calendarConnected,
  onRemoveProposed,
  onRefresh,
  onNotify,
}: UnifiedTimelineProps) {
  const [showIcalManager, setShowIcalManager] = useState(false);
  const [feedName, setFeedName] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [isSavingFeed, setIsSavingFeed] = useState(false);
  const [deletingFeedId, setDeletingFeedId] = useState<string | null>(null);

  const syncedLifeOsSlots = new Set(
    existingCalendarEvents
      .filter((event) => event.isLifeOS)
      .map((event) => `${toMs(event.startIso)}-${toMs(event.endIso)}`)
  );

  const items: TimelineItem[] = [
    ...existingCalendarEvents.map((event) => ({
      kind: "existing" as const,
      key: `existing-${event.id}`,
      startMs: toMs(event.startIso),
      event,
    })),
    ...proposedEvents
      .map((event, proposedIndex) => ({
        kind: "proposed" as const,
        key: `proposed-${proposedIndex}-${event.startIso}`,
        startMs: toMs(event.startIso),
        proposedIndex,
        event,
      }))
      .filter((item) => {
        if (!approvedOnCalendar) return true;
        const slotKey = `${toMs(item.event.startIso)}-${toMs(item.event.endIso)}`;
        return !syncedLifeOsSlots.has(slotKey);
      }),
  ].sort((a, b) => a.startMs - b.startMs);

  async function handleAddIcalFeed(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!feedName.trim() || !feedUrl.trim()) return;
    setIsSavingFeed(true);
    try {
      const response = await fetch("/api/ical-feeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: feedName.trim(),
          url: feedUrl.trim(),
        }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Impossibile aggiungere feed iCal");
      }

      setFeedName("");
      setFeedUrl("");
      onNotify("success", "Feed iCalendar collegato e sincronizzato.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore collegamento iCalendar."
      );
    } finally {
      setIsSavingFeed(false);
    }
  }

  async function handleDeleteIcalFeed(id: string) {
    setDeletingFeedId(id);
    try {
      const response = await fetch(`/api/ical-feeds/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Rimozione feed iCal non riuscita");
      }
      onNotify("info", "Feed iCalendar rimosso.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore rimozione feed iCal."
      );
    } finally {
      setDeletingFeedId(null);
    }
  }

  return (
    <section
      aria-label="Timeline giornaliera unificata"
      className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-5 shadow-xl shadow-black/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-700/80 bg-zinc-900 text-zinc-200">
            <Calendar className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-100">
              Timeline Unificata di Oggi
            </h3>
            <p className="text-xs text-zinc-400">
              {calendarConnected
                ? "Multi-calendario Google + feed .ics + blocchi LifeOS"
                : icalFeeds.length > 0
                  ? "Feed iCalendar (.ics) + blocchi LifeOS"
                  : "Blocchi LifeOS (connetti Google Calendar o aggiungi .ics)"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowIcalManager((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 transition hover:border-sky-500/40 hover:text-sky-200"
          >
            {showIcalManager ? (
              <>
                <X className="h-3 w-3" aria-hidden="true" />
                <span>Chiudi iCal</span>
              </>
            ) : (
              <>
                <Plus className="h-3 w-3 text-sky-400" aria-hidden="true" />
                <span>iCal ({icalFeeds.length})</span>
              </>
            )}
          </button>

          <span className="rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-1 font-mono text-[11px] tabular-nums text-zinc-400">
            {items.length} {items.length === 1 ? "blocco" : "blocchi"}
          </span>
        </div>
      </div>

      {/* Collapsible iCalendar (.ics) Feed Manager */}
      {showIcalManager && (
        <div className="mt-4 space-y-3 rounded-xl border border-sky-500/30 bg-zinc-950/80 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Collega feed iCalendar (.ics / webcal://)</span>
          </div>

          <form
            onSubmit={(e) => void handleAddIcalFeed(e)}
            className="grid gap-2 sm:grid-cols-12"
          >
            <input
              type="text"
              required
              maxLength={80}
              placeholder="Nome (es. PoliMi Lezioni)"
              value={feedName}
              onChange={(e) => setFeedName(e.target.value)}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-sky-500 sm:col-span-4"
            />
            <input
              type="text"
              required
              maxLength={1000}
              placeholder="https://... o webcal://..."
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-sky-500 sm:col-span-6"
            />
            <button
              type="submit"
              disabled={isSavingFeed}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-sky-400 disabled:opacity-60 sm:col-span-2"
            >
              {isSavingFeed ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <span>Aggiungi</span>
              )}
            </button>
          </form>

          {icalFeeds.length > 0 && (
            <div className="space-y-1.5 border-t border-zinc-800/80 pt-2.5">
              {icalFeeds.map((feed) => (
                <div
                  key={feed.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-zinc-200">
                      {feed.name}
                    </p>
                    <p className="truncate font-mono text-[10px] text-zinc-500">
                      {feed.url}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteIcalFeed(feed.id)}
                    disabled={deletingFeedId === feed.id}
                    aria-label={`Rimuovi feed ${feed.name}`}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-zinc-700 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                  >
                    {deletingFeedId === feed.id ? (
                      <Loader2
                        className="h-3 w-3 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {items.length === 0 ? (
        <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
          Nessun evento in agenda o blocco proposto per oggi.
        </div>
      ) : (
        <div className="mt-4 space-y-2.5">
          {items.map((item) => {
            if (item.kind === "existing") {
              const { event } = item;
              const badgeLabel =
                event.calendarName ||
                (event.source === "ical" ? "iCal" : "CALENDAR");

              return (
                <div
                  key={item.key}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    event.isLifeOS
                      ? "border-emerald-500/35 bg-emerald-950/20"
                      : event.source === "ical"
                        ? "border-sky-500/25 bg-sky-950/15"
                        : "border-zinc-800 bg-zinc-900/80"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold tabular-nums text-zinc-300">
                          {formatTimeHHMM(event.startIso)} –{" "}
                          {formatTimeHHMM(event.endIso)}
                        </span>
                        {event.isLifeOS ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Sincronizzato
                          </span>
                        ) : (
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                              event.source === "ical"
                                ? "border-sky-500/35 bg-sky-500/12 text-sky-300"
                                : "border-zinc-700 bg-zinc-800/80 text-zinc-300"
                            }`}
                          >
                            {badgeLabel}
                          </span>
                        )}
                      </div>

                      <p className="truncate text-sm font-semibold text-zinc-100">
                        {event.summary}
                      </p>

                      {event.location && (
                        <p className="flex items-center gap-1 text-xs text-zinc-400">
                          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{event.location}</span>
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            const { event, proposedIndex } = item;
            const style = CATEGORY_STYLES[event.category];

            return (
              <div
                key={item.key}
                className={`rounded-xl border p-3.5 transition-colors ${style.card}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${style.time}`}
                      >
                        {formatTimeHHMM(event.startIso)} –{" "}
                        {formatTimeHHMM(event.endIso)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider ${style.pill}`}
                      >
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                        {event.category}
                      </span>
                      {approvedOnCalendar && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
                          Confermato
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-semibold text-zinc-50">
                      {event.title}
                    </p>
                    <p className="text-xs leading-relaxed text-zinc-300">
                      {event.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRemoveProposed(proposedIndex)}
                    disabled={approvedOnCalendar}
                    aria-label={`Rimuovi blocco ${event.title}`}
                    title={
                      approvedOnCalendar
                        ? "Piano già sincronizzato su Calendar"
                        : "Rimuovi blocco proposto"
                    }
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-700/70 bg-zinc-900/80 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-zinc-700/70 disabled:hover:bg-zinc-900/80 disabled:hover:text-zinc-400"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
