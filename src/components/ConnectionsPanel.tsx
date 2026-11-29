"use client";

import {
  AlertTriangle,
  CalendarCheck2,
  CheckCircle2,
  ExternalLink,
  HeartPulse,
  Link2,
  ListChecks,
  LogOut,
  RefreshCw,
  Smartphone,
} from "lucide-react";

interface ConnectionsPanelProps {
  calendarConnected: boolean;
  googleTasksConnected: boolean;
  googleTasksErrorHint: string | null;
  googleHealthConnected: boolean;
  hasBiometrics: boolean;
  isSyncingHealth: boolean;
  isDisconnecting: boolean;
  onSyncHealth: (days?: number) => void;
  onDisconnectGoogle: () => void;
}

export function ConnectionsPanel({
  calendarConnected,
  googleTasksConnected,
  googleTasksErrorHint,
  googleHealthConnected,
  hasBiometrics,
  isSyncingHealth,
  isDisconnecting,
  onSyncHealth,
  onDisconnectGoogle,
}: ConnectionsPanelProps) {
  const anyGoogleConnected =
    calendarConnected || googleHealthConnected || googleTasksConnected;

  return (
    <section
      aria-label="Gestione connessioni Google e Pixel Watch 4"
      className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)] sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F5F0] px-3 py-1 text-[11px] font-semibold text-[#55555C]">
            <Link2 className="h-3 w-3" aria-hidden="true" />
            Hub Integrazioni
          </span>
          <h2 className="mt-2 text-lg font-bold tracking-tight text-[#141414]">
            Connessioni Google &amp; Pixel Watch 4
          </h2>
          <p className="mt-0.5 text-xs text-[#66666E]">
            Un unico collegamento gestisce Google Calendar, Google Tasks e Google Health. Puoi scollegare o aggiornare i permessi in qualsiasi momento.
          </p>
        </div>

        {anyGoogleConnected && (
          <button
            type="button"
            onClick={onDisconnectGoogle}
            disabled={isDisconnecting}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#FCE3E5] px-4 py-2 text-xs font-bold text-[#9F2432] transition hover:bg-[#F8D0D4] disabled:opacity-60"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {isDisconnecting ? "Scollegamento..." : "Scollega Account Google"}
            </span>
          </button>
        )}
      </div>

      {/* Individual Service Cards */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div
          className={`rounded-[22px] p-4 transition ${
            calendarConnected ? "bg-[#CBEAD3]" : "bg-[#F5F5F0]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
              <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                calendarConnected
                  ? "bg-white/90 text-[#14532D]"
                  : "bg-white text-[#66666E]"
              }`}
            >
              {calendarConnected ? "Connesso" : "Off"}
            </span>
          </div>
          <h3 className="mt-3 text-sm font-bold text-[#141414]">
            Google Calendar
          </h3>
          <p className="mt-0.5 text-[11px] text-[#45454C]">
            Legge tutti i calendari e blocca corse e pasti in agenda.
          </p>
        </div>

        <div
          className={`rounded-[22px] p-4 transition ${
            googleTasksConnected ? "bg-[#CBE5F5]" : "bg-[#F5F5F0]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
              <ListChecks className="h-4 w-4" aria-hidden="true" />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                googleTasksConnected
                  ? "bg-white/90 text-[#1E3A5F]"
                  : "bg-white text-[#66666E]"
              }`}
            >
              {googleTasksConnected ? "Connesso" : "Off"}
            </span>
          </div>
          <h3 className="mt-3 text-sm font-bold text-[#141414]">
            Google Tasks
          </h3>
          <p className="mt-0.5 text-[11px] text-[#45454C]">
            {googleTasksErrorHint
              ? googleTasksErrorHint
              : "Sincronizzazione bidirezionale dei tuoi To-Do personali."}
          </p>
        </div>

        <div
          className={`rounded-[22px] p-4 transition ${
            googleHealthConnected ? "bg-[#E5D1F5]" : "bg-[#F5F5F0]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
              <HeartPulse className="h-4 w-4" aria-hidden="true" />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                googleHealthConnected
                  ? "bg-white/90 text-[#4C1D95]"
                  : "bg-white text-[#66666E]"
              }`}
            >
              {googleHealthConnected ? "Autorizzato" : "Off"}
            </span>
          </div>
          <h3 className="mt-3 text-sm font-bold text-[#141414]">
            Google Health API
          </h3>
          <p className="mt-0.5 text-[11px] text-[#45454C]">
            Sonno, RHR, peso e corse dal Pixel Watch 4 (auto-sync 15 min).
          </p>
        </div>

        <div className="rounded-[22px] bg-[#F4D8BA] p-4">
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
              <Smartphone className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-[10px] font-bold text-[#7C2D12]">
              Attivo
            </span>
          </div>
          <h3 className="mt-3 text-sm font-bold text-[#141414]">
            Health Connect Webhook
          </h3>
          <p className="mt-0.5 text-[11px] text-[#45454C]">
            Endpoint diretto{" "}
            <code className="font-mono font-semibold">/api/sync/health</code>{" "}
            sempre pronto da telefono.
          </p>
        </div>
      </div>

      {/* Troubleshooting guidance when connected but biometrics not loaded yet */}
      {googleHealthConnected && !hasBiometrics && (
        <div className="mt-4 flex flex-wrap items-start justify-between gap-3 rounded-[20px] bg-[#FDF1E6] p-4 text-xs text-[#6B3710]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[#C2621A]"
              aria-hidden="true"
            />
            <div>
              <p className="font-bold">
                Permessi Google Health da rigenerare dopo l&apos;abilitazione API?
              </p>
              <p className="mt-0.5 leading-relaxed text-[#7C461B]">
                Verifica su Google Cloud → Accesso ai dati che i 3 scope{" "}
                <code className="font-mono font-semibold">googlehealth.*</code>{" "}
                siano salvati, poi clicca{" "}
                <strong>Scollega Account Google</strong> qui sopra e infine{" "}
                <strong>Connetti Google (Tutto)</strong> per creare un token pulito.
              </p>
            </div>
          </div>
          <a
            href="https://console.cloud.google.com/auth/scopes?project=748152253747"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-[#141414] shadow-xs transition hover:bg-[#141414] hover:text-white"
          >
            <span>Apri Accesso ai dati</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      )}

      {/* Primary Action Buttons */}
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <a
          href="/api/auth/google?scope=health"
          className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E] active:scale-[0.98]"
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-[#A7F3D0]" aria-hidden="true" />
          <span>
            {anyGoogleConnected
              ? "Aggiorna Permessi Google (Tutto)"
              : "Connetti Google (Calendar + Tasks + Health)"}
          </span>
        </a>

        <a
          href="/api/auth/google"
          className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#F5F5F0] px-4 py-2.5 text-xs font-semibold text-[#141414] transition hover:bg-[#EAEAE3]"
        >
          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Solo Calendar + Tasks</span>
        </a>

        {googleHealthConnected && (
          <button
            type="button"
            onClick={() => onSyncHealth(90)}
            disabled={isSyncingHealth}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#CBEAD3] px-4 py-2.5 text-xs font-bold text-[#14532D] transition hover:bg-[#BBE2C6] disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isSyncingHealth ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>
              {isSyncingHealth ? "Sincronizzazione..." : "Sincronizza Health (90g)"}
            </span>
          </button>
        )}
      </div>
    </section>
  );
}
