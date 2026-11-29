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
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-black/[0.06] bg-[#F5F5F0]/88 backdrop-blur-md pb-safe">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-3">
        {approvedOnCalendar ? (
          <div className="flex w-full items-center justify-center gap-2 rounded-full bg-[#CBEAD3] px-5 py-3 text-sm font-bold text-[#14532D] shadow-sm">
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Piano Sincronizzato ✓</span>
          </div>
        ) : !calendarConnected ? (
          <a
            href="/api/auth/google?scope=health"
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#2A2A2E] active:scale-[0.99]"
          >
            <Link2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Connetti Google per Sincronizzare</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={onApprove}
            disabled={isApproving || proposedCount === 0}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#2A2A2E] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#E4E4DC] disabled:text-[#787880]"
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
                <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-xs tabular-nums">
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
