import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockIsSupabaseConfigured, mockSyncGoogleHealthData } = vi.hoisted(
  () => ({
    mockIsSupabaseConfigured: vi.fn(() => true),
    mockSyncGoogleHealthData: vi.fn(),
  })
);

vi.mock("@/lib/supabase/server", () => ({
  isSupabaseConfigured: mockIsSupabaseConfigured,
}));

vi.mock("@/lib/google-health", () => {
  class MockGoogleHealthScopeError extends Error {
    readonly status = 403;
    constructor(message: string) {
      super(message);
      this.name = "GoogleHealthScopeError";
    }
  }
  return {
    GoogleHealthScopeError: MockGoogleHealthScopeError,
    syncGoogleHealthData: mockSyncGoogleHealthData,
  };
});

import { GET as cronSyncHealthGet } from "@/app/api/cron/sync-health/route";
import { GoogleHealthScopeError } from "@/lib/google-health";

describe("GET /api/cron/sync-health", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
    process.env.CRON_SECRET = "test-cron-secret";
    process.env.HEALTH_SYNC_API_KEY = "test-health-api-key";
  });

  it("returns 401 when bearer authorization is missing or invalid", async () => {
    const missingRes = await cronSyncHealthGet(
      new NextRequest("http://localhost:3000/api/cron/sync-health")
    );
    expect(missingRes.status).toBe(401);

    const wrongRes = await cronSyncHealthGet(
      new NextRequest("http://localhost:3000/api/cron/sync-health", {
        headers: { Authorization: "Bearer wrong-token" },
      })
    );
    expect(wrongRes.status).toBe(401);
  });

  it("returns 200 and triggers 7-day sync with CRON_SECRET or HEALTH_SYNC_API_KEY", async () => {
    mockSyncGoogleHealthData.mockResolvedValue({
      ok: true,
      syncedDays: 3,
      syncedWorkouts: 1,
      daysRequested: 7,
      warnings: [],
    });

    const cronRes = await cronSyncHealthGet(
      new NextRequest("http://localhost:3000/api/cron/sync-health", {
        headers: { Authorization: "Bearer test-cron-secret" },
      })
    );
    expect(cronRes.status).toBe(200);
    expect(mockSyncGoogleHealthData).toHaveBeenCalledWith({ days: 7 });

    const body = (await cronRes.json()) as {
      ok: boolean;
      syncedDays: number;
      triggeredAt: string;
    };
    expect(body.ok).toBe(true);
    expect(body.syncedDays).toBe(3);
    expect(typeof body.triggeredAt).toBe("string");

    const localKeyRes = await cronSyncHealthGet(
      new NextRequest("http://localhost:3000/api/cron/sync-health?days=14", {
        headers: { Authorization: "Bearer test-health-api-key" },
      })
    );
    expect(localKeyRes.status).toBe(200);
    expect(mockSyncGoogleHealthData).toHaveBeenCalledWith({ days: 14 });
  });

  it("maps GoogleHealthScopeError to 403", async () => {
    mockSyncGoogleHealthData.mockRejectedValue(
      new GoogleHealthScopeError("Google Health scope missing")
    );

    const res = await cronSyncHealthGet(
      new NextRequest("http://localhost:3000/api/cron/sync-health", {
        headers: { Authorization: "Bearer test-cron-secret" },
      })
    );
    expect(res.status).toBe(403);
  });
});
