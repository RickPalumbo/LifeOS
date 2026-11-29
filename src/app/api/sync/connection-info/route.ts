import os from "node:os";
import { NextResponse } from "next/server";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function detectLanIpv4(): string | null {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (
        info.family === "IPv4" &&
        !info.internal &&
        !info.address.startsWith("169.254.")
      ) {
        return info.address;
      }
    }
  }
  return null;
}

export async function GET(): Promise<NextResponse> {
  const lanIp = detectLanIpv4();
  const port = process.env.PORT || "3000";
  const baseHost = lanIp ? `http://${lanIp}:${port}` : `http://localhost:${port}`;
  const webhookUrl = `${baseHost}/api/sync/hc-webhook`;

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
      apiKeyConfigured: Boolean(process.env.HEALTH_SYNC_API_KEY?.trim()),
      lastBiometricsDate,
      totalBiometricsDays,
      totalWorkouts,
    },
    { status: 200 }
  );
}
