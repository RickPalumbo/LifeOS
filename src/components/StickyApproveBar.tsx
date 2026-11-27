"use client";

import { CalendarPlus, Check, Link2, Loader2 } from "lucide-react";

interface StickyApproveBarProps {
  calendarConnected: boolean;
  approvedOnCalendar: boolean;
  isApproving: boolean;
  proposedCount: number;
  onApprove: () => void;
}

export function StickyApproveBar({
  calendarConnected,
  approvedOnCalendar,
  isApproving,
  proposedCount,
  onApprove,
}: StickyApproveBarProps) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800/80 bg-[#09090B]/85 backdrop-blur-md pb-safe">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-3">
        {approvedOnCalendar ? (
          <div className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-sm font-bold text-emerald-300 shadow-lg shadow-emerald-950/30">
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Piano Sincronizzato ✓</span>
          </div>
        ) : !calendarConnected ? (
          <a
            href="/api/auth/google"
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500 px-4 py-3 text-sm font-bold text-zinc-950 shadow-lg shadow-amber-950/30 transition hover:bg-amber-400 active:scale-[0.99]"
          >
            <Link2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Connetti Google Calendar per Sincronizzare</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={onApprove}
            disabled={isApproving || proposedCount === 0}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-zinc-950 shadow-lg shadow-emerald-950/40 transition hover:bg-emerald-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 disabled:shadow-none"
          >
            {isApproving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Sincronizzazione su Calendar…</span>
              </>
            ) : proposedCount === 0 ? (
              <span>Nessun blocco da sincronizzare</span>
            ) : (
              <>
                <CalendarPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Approva e Blocca su Google Calendar</span>
                <span className="rounded-md bg-zinc-950/20 px-1.5 py-0.5 font-mono text-xs tabular-nums">
                  {proposedCount}
                </span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
