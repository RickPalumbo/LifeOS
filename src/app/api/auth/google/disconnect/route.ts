import { NextResponse } from "next/server";
import { clearStoredGoogleTokens } from "@/lib/google-calendar";

export async function POST(): Promise<NextResponse> {
  try {
    await clearStoredGoogleTokens();
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to disconnect Google Calendar.";
    console.error("Google Calendar disconnect error:", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
