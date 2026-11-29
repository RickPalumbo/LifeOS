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
    card: "bg-[#E9D8FA] border border-[#D4B8F5]",
    pill: "bg-white text-[#4C1D95]",
    time: "text-[#4C1D95]",
  },
  MEAL: {
    card: "bg-[#F4D8BA] border border-[#EBC49B]",
    pill: "bg-white text-[#5C3D21]",
    time: "text-[#5C3D21]",
  },
  RECOVERY: {
    card: "bg-[#CBE5F5] border border-[#B2D7EE]",
    pill: "bg-white text-[#1E3A5F]",
    time: "text-[#1E3A5F]",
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
      className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E5D1F5] text-[#4C1D95]">
            <Calendar className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-[#141414]">
              Timeline Unificata di Oggi
            </h3>
            <p className="text-xs text-[#66666E]">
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
            className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-[#F5F5F0] px-3 py-1 text-[11px] font-bold text-[#141414] transition hover:bg-[#EAEAE3]"
          >
            {showIcalManager ? (
              <>
                <X className="h-3 w-3" aria-hidden="true" />
                <span>Chiudi iCal</span>
              </>
            ) : (
              <>
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>iCal ({icalFeeds.length})</span>
              </>
            )}
          </button>

          <span className="rounded-full bg-[#F5F5F0] px-3 py-1 font-mono text-[11px] font-bold tabular-nums text-[#55555C]">
            {items.length} {items.length === 1 ? "blocco" : "blocchi"}
          </span>
        </div>
      </div>

      {/* Collapsible iCalendar (.ics) Feed Manager */}
      {showIcalManager && (
        <div className="mt-4 space-y-3 rounded-[20px] bg-[#CBE5F5]/65 p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-[#1E3A5F]">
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
              className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#141414] placeholder:text-[#8E8E95] outline-none focus:border-[#111111] sm:col-span-4"
            />
            <input
              type="text"
              required
              maxLength={1000}
              placeholder="https://... o webcal://..."
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              className="rounded-xl border border-black/10 bg-white px-3 py-2 font-mono text-xs text-[#141414] placeholder:text-[#8E8E95] outline-none focus:border-[#111111] sm:col-span-6"
            />
            <button
              type="submit"
              disabled={isSavingFeed}
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#2A2A2E] disabled:opacity-60 sm:col-span-2"
            >
              {isSavingFeed ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <span>Aggiungi</span>
              )}
            </button>
          </form>

          {icalFeeds.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {icalFeeds.map((feed) => (
                <div
                  key={feed.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs shadow-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-bold text-[#141414]">
                      {feed.name}
                    </p>
                    <p className="truncate font-mono text-[10px] text-[#66666E]">
                      {feed.url}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteIcalFeed(feed.id)}
                    disabled={deletingFeedId === feed.id}
                    aria-label={`Rimuovi feed ${feed.name}`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FCE3E5] text-[#9F2432] transition hover:bg-[#F8D0D4] disabled:opacity-40"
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
        <div className="mt-4 rounded-[20px] bg-[#F5F5F0] p-4 text-center text-xs text-[#66666E]">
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
                  className={`rounded-[22px] p-4 transition-colors ${
                    event.isLifeOS
                      ? "bg-[#CBEAD3]"
                      : event.source === "ical"
                        ? "bg-[#CBE5F5]/75"
                        : "bg-[#F5F5F0]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold tabular-nums text-[#33333A]">
                          {formatTimeHHMM(event.startIso)} –{" "}
                          {formatTimeHHMM(event.endIso)}
                        </span>
                        {event.isLifeOS ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#14532D] shadow-xs">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Sincronizzato
                          </span>
                        ) : (
                          <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#45454C] shadow-xs">
                            {badgeLabel}
                          </span>
                        )}
                      </div>

                      <p className="truncate text-sm font-bold text-[#141414]">
                        {event.summary}
                      </p>

                      {event.location && (
                        <p className="flex items-center gap-1 text-xs text-[#55555C]">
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
                className={`rounded-[22px] p-4 transition-colors ${style.card}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${style.time}`}
                      >
                        {formatTimeHHMM(event.startIso)} –{" "}
                        {formatTimeHHMM(event.endIso)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-wider shadow-xs ${style.pill}`}
                      >
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                        {event.category}
                      </span>
                      {approvedOnCalendar && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#14532D]">
                          Confermato
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-bold text-[#141414]">
                      {event.title}
                    </p>
                    <p className="text-xs leading-relaxed text-[#33333A]">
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
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/80 text-[#55555C] transition hover:bg-[#FCE3E5] hover:text-[#9F2432] disabled:cursor-not-allowed disabled:opacity-35"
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
