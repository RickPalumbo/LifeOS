import { NextResponse } from "next/server";
import { GoogleCalendarAuthError } from "@/lib/google-calendar";
import {
  GoogleHealthScopeError,
  syncGoogleHealthData,
} from "@/lib/google-health";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(): Promise<NextResponse> {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Supabase non è configurato sul server." },
        { status: 503 }
      );
    }

    const result = await syncGoogleHealthData(14);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof GoogleHealthScopeError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    const message =
      err instanceof Error
        ? err.message
        : "Errore sincronizzazione Google Health.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
