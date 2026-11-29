"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import {
  Activity,
  AlertTriangle,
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

interface CandidateNetworkUrl {
  interfaceName: string;
  address: string;
  url: string;
}

interface WebhookAttemptLog {
  timestampIso: string;
  status: number;
  summary: string;
  topLevelKeys: string[];
  syncedDays: number;
  syncedWorkouts: number;
  error?: string;
}

interface ConnectionInfoResponse {
  webhookUrl: string;
  lanIp: string | null;
  interfaceName: string | null;
  candidateUrls?: CandidateNetworkUrl[];
  apiKeyConfigured: boolean;
  lastBiometricsDate: string | null;
  totalBiometricsDays: number;
  totalWorkouts: number;
  lastWebhookAttempt: WebhookAttemptLog | null;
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
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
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

  async function handleCopyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      onNotify("success", "URL Webhook copiato negli appunti.");
      window.setTimeout(() => {
        setCopiedUrl((prev) => (prev === url ? null : prev));
      }, 2000);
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

  const primaryUrl =
    connInfo?.webhookUrl ?? "http://localhost:3000/api/sync/hc-webhook";
  const lastAttempt = connInfo?.lastWebhookAttempt ?? null;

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
              Collegamento diretto e pulito per agenda multi-calendario e attività personali.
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
              Riceve automaticamente sonno, RHR, HRV, peso e corse direttamente da Health Connect sul tuo telefono Pixel.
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

        {/* Auto-detected Wi-Fi / Tailscale Webhook URL */}
        <div className="mt-4 space-y-3 rounded-[22px] bg-[#F5F5F0] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#55555C]">
                URL Webhook prioritario ({connInfo?.interfaceName ?? "Locale"})
              </p>
              <code className="mt-1 block break-all font-mono text-xs font-bold text-[#141414]">
                {primaryUrl}
              </code>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyUrl(primaryUrl)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#2A2A2E]"
            >
              {copiedUrl === primaryUrl ? (
                <>
                  <Check
                    className="h-3.5 w-3.5 text-[#A7F3D0]"
                    aria-hidden="true"
                  />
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

          {connInfo?.candidateUrls && connInfo.candidateUrls.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-2.5 text-[11px]">
              <span className="font-semibold text-[#55555C]">
                Tutti gli URL rilevati:
              </span>
              {connInfo.candidateUrls.map((cand) => (
                <button
                  key={cand.url}
                  type="button"
                  onClick={() => void handleCopyUrl(cand.url)}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-mono font-semibold text-[#141414] shadow-xs transition hover:bg-[#EAEAE3]"
                >
                  <span>
                    {cand.interfaceName}: {cand.address}
                  </span>
                  {copiedUrl === cand.url && (
                    <Check className="h-3 w-3 text-[#16A34A]" aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Live Webhook Diagnostics Box */}
          <div
            className={`rounded-[18px] p-3.5 text-xs ${
              lastAttempt === null
                ? "bg-[#FDF1E6] text-[#6B3710]"
                : lastAttempt.status === 200
                  ? "bg-[#DCF2E2] text-[#14532D]"
                  : "bg-[#FCE3E5] text-[#9F2432]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold">
                {lastAttempt === null ? (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>Diagnostica Webhook in tempo reale</span>
              </div>
              {lastAttempt && (
                <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold">
                  HTTP {lastAttempt.status}
                </span>
              )}
            </div>

            {lastAttempt === null ? (
              <p className="mt-1 leading-relaxed">
                Nessuna richiesta dal telefono è ancora arrivata su questo server. Se usi una rete Wi-Fi pubblica/universitaria, Windows blocca la porta 3000 e il router isola i dispositivi: accendi{" "}
                <strong>Tailscale</strong> sul PC e sul telefono (oppure deploya gratis su Vercel HTTPS) e premi <strong>Aggiorna stato</strong>.
              </p>
            ) : (
              <div className="mt-1 space-y-1">
                <p className="font-semibold">{lastAttempt.summary}</p>
                <p className="font-mono text-[10px] opacity-85">
                  {lastAttempt.timestampIso} • Chiavi:{" "}
                  {lastAttempt.topLevelKeys.join(", ") || "—"}
                </p>
                {lastAttempt.error && (
                  <p className="font-medium">{lastAttempt.error}</p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5 border-t border-black/[0.06] pt-3 text-xs text-[#45454C]">
            <p className="font-bold text-[#141414]">
              Setup in HC Webhook sul telefono:
            </p>
            <ol className="list-decimal space-y-1 pl-4">
              <li>
                Imposta URL POST = URL qui sopra (consigliato{" "}
                <strong>Tailscale</strong> se sei fuori casa o su Wi-Fi pubblico).
              </li>
              <li>
                Aggiungi header{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] font-bold">
                  X-Webhook-Token
                </code>{" "}
                (oppure{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                  Authorization: Bearer ...
                </code>
                ) con il valore di{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                  HEALTH_SYNC_API_KEY
                </code>{" "}
                in <code className="font-mono">C:\Dev\LIFEOS\.env.local</code>.
              </li>
              <li>
                Premi <strong>Test / Sync</strong> nell&apos;app e poi{" "}
                <strong>Aggiorna stato</strong> qui sopra per verificare l&apos;arrivo in diretta.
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
                Carica subito i tuoi file{" "}
                <code className="font-mono">sleep-*.json</code>,{" "}
                <code className="font-mono">exercise-*.json</code>,{" "}
                <code className="font-mono">resting_heart_rate-*.json</code> o export Health Connect.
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
