"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import {
  CalendarCheck2,
  Check,
  CheckCircle2,
  ClipboardCopy,
  FileJson,
  ListChecks,
  Loader2,
  LogOut,
  RefreshCw,
  Smartphone,
  Upload,
} from "lucide-react";

interface ConnectionsPanelProps {
  calendarConnected: boolean;
  googleTasksConnected: boolean;
  googleTasksErrorHint: string | null;
  hasBiometrics: boolean;
  isDisconnecting: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
  onDisconnectGoogle: () => void;
}

interface ConnectionInfoResponse {
  webhookUrl: string;
  lanIp: string | null;
  apiKeyConfigured: boolean;
  lastBiometricsDate: string | null;
  totalBiometricsDays: number;
  totalWorkouts: number;
}

export function ConnectionsPanel({
  calendarConnected,
  googleTasksConnected,
  googleTasksErrorHint,
  hasBiometrics,
  isDisconnecting,
  onRefresh,
  onNotify,
  onDisconnectGoogle,
}: ConnectionsPanelProps) {
  const [connInfo, setConnInfo] = useState<ConnectionInfoResponse | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [isImportingFiles, setIsImportingFiles] = useState(false);
  const [isLoadingInfo, setIsLoadingInfo] = useState(true);

  const anyGoogleConnected = calendarConnected || googleTasksConnected;

  async function loadConnectionInfo() {
    setIsLoadingInfo(true);
    try {
      const res = await fetch("/api/sync/connection-info", {
        cache: "no-store",
      });
      if (res.ok) {
        const body = (await res.json()) as ConnectionInfoResponse;
        setConnInfo(body);
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setIsLoadingInfo(false);
    }
  }

  useEffect(() => {
    void loadConnectionInfo();
  }, []);

  async function handleCopyWebhookUrl() {
    if (!connInfo?.webhookUrl) return;
    try {
      await navigator.clipboard.writeText(connInfo.webhookUrl);
      setCopiedUrl(true);
      onNotify("success", "URL Webhook Wi-Fi copiato negli appunti.");
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      onNotify("error", "Impossibile copiare l'URL negli appunti.");
    }
  }

  async function handleImportJsonFiles(e: ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setIsImportingFiles(true);
    try {
      const selected = Array.from(fileList).slice(0, 20);
      const parsedFiles = await Promise.all(
        selected.map(async (file) => {
          const text = await file.text();
          return {
            name: file.name,
            content: JSON.parse(text) as unknown,
          };
        })
      );

      const response = await fetch("/api/sync/import-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: parsedFiles }),
      });
      const body = (await response.json()) as {
        error?: string;
        syncedDays?: number;
        syncedWorkouts?: number;
        matchedPlanSessions?: number;
      };
      if (!response.ok) {
        throw new Error(body.error || "Importazione file JSON non riuscita.");
      }

      const matchMsg =
        (body.matchedPlanSessions ?? 0) > 0
          ? ` e abbinato ${body.matchedPlanSessions} uscite al piano`
          : "";
      onNotify(
        "success",
        `Importati ${body.syncedDays ?? 0} giorni biometrici e ${body.syncedWorkouts ?? 0} allenamenti reali${matchMsg}!`
      );
      await Promise.all([onRefresh(), loadConnectionInfo()]);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error
          ? err.message
          : "Errore lettura o importazione file JSON."
      );
    } finally {
      setIsImportingFiles(false);
      e.target.value = "";
    }
  }

  return (
    <div className="space-y-4">
      {/* Section 1: Google Calendar & Google Tasks */}
      <section
        aria-label="Connessione Google Calendar e Tasks"
        className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)] sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#CBEAD3] px-3 py-1 text-[11px] font-bold text-[#14532D]">
              1 · Google Workspace
            </span>
            <h2 className="mt-2 text-lg font-bold tracking-tight text-[#141414]">
              Google Calendar &amp; Google Tasks
            </h2>
            <p className="mt-0.5 text-xs text-[#66666E]">
              Collegamento diretto e pulito (senza scope bloccati) per agenda multi-calendario e attività personali.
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
                {isDisconnecting
                  ? "Scollegamento..."
                  : "Scollega Account Google"}
              </span>
            </button>
          )}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div
            className={`rounded-[22px] p-4 ${
              calendarConnected ? "bg-[#CBEAD3]" : "bg-[#F5F5F0]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
                <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#141414]">
                {calendarConnected ? "Connesso" : "Non collegato"}
              </span>
            </div>
            <h3 className="mt-3 text-sm font-bold text-[#141414]">
              Google Calendar
            </h3>
            <p className="mt-0.5 text-[11px] text-[#45454C]">
              Legge gli impegni e salva gli slot di corsa con un clic.
            </p>
          </div>

          <div
            className={`rounded-[22px] p-4 ${
              googleTasksConnected ? "bg-[#CBE5F5]" : "bg-[#F5F5F0]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#141414] shadow-xs">
                <ListChecks className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#141414]">
                {googleTasksConnected ? "Connesso" : "Non collegato"}
              </span>
            </div>
            <h3 className="mt-3 text-sm font-bold text-[#141414]">
              Google Tasks
            </h3>
            <p className="mt-0.5 text-[11px] text-[#45454C]">
              {googleTasksErrorHint
                ? googleTasksErrorHint
                : "Sincronizza i tuoi To-Do con l'app Google Tasks."}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <a
            href="/api/auth/google"
            className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E]"
          >
            <CheckCircle2
              className="h-3.5 w-3.5 text-[#A7F3D0]"
              aria-hidden="true"
            />
            <span>
              {anyGoogleConnected
                ? "Riconnetti Google (Calendar + Tasks)"
                : "Connetti Google (Calendar + Tasks)"}
            </span>
          </a>
        </div>
      </section>

      {/* Section 2: Pixel Watch 4 Auto-Sync via Android Health Connect (HC Webhook) */}
      <section
        aria-label="Auto-Sync Pixel Watch 4 via Health Connect"
        className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)] sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E5D1F5] px-3 py-1 text-[11px] font-bold text-[#4C1D95]">
              2 · Pixel Watch 4 · Auto-Sync Reale
            </span>
            <h2 className="mt-2 text-lg font-bold tracking-tight text-[#141414]">
              Android Health Connect (HC Webhook)
            </h2>
            <p className="mt-0.5 text-xs text-[#66666E]">
              L&apos;API cloud Google Health è riservata ai partner aziendali: collegandoti da Health Connect sul tuo telefono Pixel sincronizzi sonno, RHR, HRV, peso e corse in automatico senza approvazioni Google.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void Promise.all([loadConnectionInfo(), onRefresh()])}
            disabled={isLoadingInfo}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F5F0] px-3.5 py-2 text-xs font-bold text-[#141414] transition hover:bg-[#EAEAE3] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingInfo ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Aggiorna stato</span>
          </button>
        </div>

        {/* Live Sync Status Pill */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-[#E5D1F5]/55 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-[#3A284C]">
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            <span>
              {connInfo && (connInfo.totalBiometricsDays > 0 || hasBiometrics)
                ? `Ultimo sync: ${connInfo.lastBiometricsDate ?? "oggi"} (${connInfo.totalBiometricsDays} giorni, ${connInfo.totalWorkouts} allenamenti)`
                : "In attesa del primo push da HC Webhook sul telefono Pixel"}
            </span>
          </div>
          <span className="rounded-full bg-white px-3 py-1 font-mono text-[11px] font-bold text-[#4C1D95]">
            {connInfo?.apiKeyConfigured
              ? "Chiave API pronta"
              : "Chiave mancante"}
          </span>
        </div>

        {/* Auto-detected Wi-Fi Webhook URL */}
        <div className="mt-4 rounded-[22px] bg-[#F5F5F0] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#55555C]">
                URL Webhook Wi-Fi rilevato per questo PC
              </p>
              <code className="mt-1 block break-all font-mono text-xs font-bold text-[#141414]">
                {connInfo?.webhookUrl ?? "http://localhost:3000/api/sync/hc-webhook"}
              </code>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyWebhookUrl()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#2A2A2E]"
            >
              {copiedUrl ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#A7F3D0]" aria-hidden="true" />
                  <span>Copiato</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copia URL</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-3 space-y-1.5 border-t border-black/[0.06] pt-3 text-xs text-[#45454C]">
            <p className="font-bold text-[#141414]">
              Setup in 60 secondi sul tuo telefono Android:
            </p>
            <ol className="list-decimal space-y-1 pl-4">
              <li>
                Installa l&apos;app gratuita open-source{" "}
                <strong>HC Webhook</strong> (cerca{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                  hcwebhook.com
                </code>{" "}
                o{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                  mcnaveen/health-connect-webhook
                </code>
                ) e concedi l&apos;accesso a Fitbit / Health Connect.
              </li>
              <li>
                Incolla l&apos;<strong>URL Webhook Wi-Fi</strong> qui sopra (stesso Wi-Fi di questo PC).
              </li>
              <li>
                Aggiungi l&apos;header{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] font-bold">
                  X-Webhook-Token
                </code>{" "}
                usando il valore di{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                  HEALTH_SYNC_API_KEY
                </code>{" "}
                presente in{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                  C:\Dev\LIFEOS\.env.local
                </code>{" "}
                e attiva il sync periodico in background.
              </li>
            </ol>
          </div>
        </div>
      </section>

      {/* Section 3: Instant Fitbit / Google Takeout / Health Connect JSON Importer */}
      <section
        aria-label="Import diretto file JSON Pixel Watch o Fitbit"
        className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)] sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F4D8BA] text-[#5C3D21]">
              <FileJson className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-sm font-bold tracking-tight text-[#141414]">
                3 · Import Istantaneo File JSON (Takeout Fitbit / Health Connect)
              </h3>
              <p className="mt-0.5 text-xs text-[#66666E]">
                Carica subito i tuoi file <code className="font-mono">sleep-*.json</code>,{" "}
                <code className="font-mono">exercise-*.json</code>,{" "}
                <code className="font-mono">resting_heart_rate-*.json</code> o export Health Connect per popolare lo storico reale.
              </p>
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#111111] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E]">
            {isImportingFiles ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Importazione...</span>
              </>
            ) : (
              <>
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Carica file JSON</span>
              </>
            )}
            <input
              type="file"
              accept=".json,application/json"
              multiple
              disabled={isImportingFiles}
              onChange={(e) => void handleImportJsonFiles(e)}
              className="sr-only"
            />
          </label>
        </div>
      </section>
    </div>
  );
}
