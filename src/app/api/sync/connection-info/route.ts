import os from "node:os";
import { NextRequest, NextResponse } from "next/server";
import { getLastWebhookAttempt } from "@/lib/health/webhook-diagnostics";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CandidateNetwork {
  interfaceName: string;
  address: string;
  priority: number;
  url: string;
}

const VIRTUAL_NAME_REGEX =
  /virtual|vbox|vmware|vethernet|hyper-v|docker|loopback|bluetooth/i;

function scoreNetworkInterface(name: string, address: string): number {
  const lower = name.toLowerCase();
  if (lower.includes("tailscale") || address.startsWith("100.")) {
    return 100;
  }
  if (VIRTUAL_NAME_REGEX.test(lower) || address.startsWith("192.168.56.")) {
    return 1;
  }
  if (
    lower.includes("wi-fi") ||
    lower.includes("wifi") ||
    lower.includes("wlan") ||
    lower.includes("wireless")
  ) {
    return 80;
  }
  return 50;
}

function detectCandidateNetworks(port: string): CandidateNetwork[] {
  const interfaces = os.networkInterfaces();
  const candidates: CandidateNetwork[] = [];

  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (
        info.family === "IPv4" &&
        !info.internal &&
        !info.address.startsWith("169.254.")
      ) {
        const priority = scoreNetworkInterface(ifaceName, info.address);
        if (priority <= 1) continue;
        candidates.push({
          interfaceName: ifaceName,
          address: info.address,
          priority,
          url: `http://${info.address}:${port}/api/sync/hc-webhook`,
        });
      }
    }
  }

  return candidates.sort((a, b) => b.priority - a.priority);
}

function isLocalOrIpHost(hostHeader: string): boolean {
  const hostOnly = hostHeader.split(":")[0]?.trim().toLowerCase() ?? "";
  if (!hostOnly) return true;
  if (hostOnly === "localhost" || hostOnly === "127.0.0.1") {
    return true;
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostOnly);
}

function detectCloudWebhookUrl(request: NextRequest): {
  host: string;
  url: string;
} | null {
  const appUrlEnv = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const forwardedHost = request.headers.get("x-forwarded-host")?.trim();
  const directHost = request.headers.get("host")?.trim();
  const host = forwardedHost || directHost || "";
  const proto =
    request.headers.get("x-forwarded-proto")?.trim() ||
    (process.env.VERCEL === "1" ? "https" : "http");

  if (process.env.VERCEL === "1" || (host && !isLocalOrIpHost(host))) {
    const resolvedHost =
      host ||
      (appUrlEnv ? appUrlEnv.replace(/^https?:\/\//i, "").replace(/\/.*$/, "") : "");
    if (resolvedHost) {
      return {
        host: resolvedHost,
        url: `${proto}://${resolvedHost}/api/sync/hc-webhook`,
      };
    }
  }

  if (appUrlEnv?.startsWith("https://")) {
    const cleanBase = appUrlEnv.replace(/\/+$/, "");
    const cleanHost = cleanBase.replace(/^https:\/\//i, "");
    return {
      host: cleanHost,
      url: `${cleanBase}/api/sync/hc-webhook`,
    };
  }

  return null;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const port = process.env.PORT || "3000";
  const cloud = detectCloudWebhookUrl(request);
  const candidateNetworks = detectCandidateNetworks(port);
  const primary = candidateNetworks[0] ?? null;

  const webhookUrl =
    cloud?.url ?? primary?.url ?? `http://localhost:${port}/api/sync/hc-webhook`;
  const lanIp = cloud?.host ?? primary?.address ?? null;
  const interfaceName = cloud
    ? "Vercel Cloud (HTTPS)"
    : primary?.interfaceName ?? null;
  const candidateUrls = cloud
    ? [
        {
          interfaceName: "Vercel Cloud (HTTPS)",
          address: cloud.host,
          url: cloud.url,
        },
      ]
    : candidateNetworks.map((c) => ({
        interfaceName: c.interfaceName,
        address: c.address,
        url: c.url,
      }));

  let lastBiometricsDate: string | null = null;
  let totalBiometricsDays = 0;
  let totalWorkouts = 0;

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseAdminClient();
      const [latestBioRes, countBioRes, countWorkoutsRes] = await Promise.all([
        supabase
          .from("biometrics_daily")
          .select("date")
          .order("date", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("biometrics_daily")
          .select("date", { count: "exact", head: true }),
        supabase
          .from("workouts_log")
          .select("id", { count: "exact", head: true }),
      ]);

      const latest = latestBioRes.data as { date: string } | null;
      lastBiometricsDate = latest?.date ?? null;
      totalBiometricsDays = countBioRes.count ?? 0;
      totalWorkouts = countWorkoutsRes.count ?? 0;
    } catch {
      // Return connection info gracefully even if stats query fails
    }
  }

  return NextResponse.json(
    {
      webhookUrl,
      lanIp,
      interfaceName,
      candidateUrls,
      apiKeyConfigured: Boolean(process.env.HEALTH_SYNC_API_KEY?.trim()),
      lastBiometricsDate,
      totalBiometricsDays,
      totalWorkouts,
      lastWebhookAttempt: getLastWebhookAttempt(),
    },
    { status: 200 }
  );
}
