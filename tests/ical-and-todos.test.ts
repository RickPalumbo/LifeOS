import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  normalizeAndValidateIcalUrl,
  parseIcsEventsForDate,
} from "@/lib/ical";

const { mockGetSupabaseAdminClient, mockIsSupabaseConfigured } = vi.hoisted(
  () => ({
    mockGetSupabaseAdminClient: vi.fn(),
    mockIsSupabaseConfigured: vi.fn(() => true),
  })
);

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: mockGetSupabaseAdminClient,
  isSupabaseConfigured: mockIsSupabaseConfigured,
}));

import { POST as createIcalFeedPost } from "@/app/api/ical-feeds/route";
import { POST as createTodoPost } from "@/app/api/todos/route";
import { PATCH as patchTodoById } from "@/app/api/todos/[id]/route";

describe("iCalendar parser & URL validation", () => {
  it("normalizes webcal:// to https:// and rejects local/private SSRF targets", () => {
    expect(
      normalizeAndValidateIcalUrl("webcal://example.com/calendar/feed.ics")
    ).toBe("https://example.com/calendar/feed.ics");

    expect(() =>
      normalizeAndValidateIcalUrl("http://localhost:8080/feed.ics")
    ).toThrow();
    expect(() =>
      normalizeAndValidateIcalUrl("http://127.0.0.1/feed.ics")
    ).toThrow();
    expect(() =>
      normalizeAndValidateIcalUrl("http://192.168.1.10/feed.ics")
    ).toThrow();
    expect(() =>
      normalizeAndValidateIcalUrl("ftp://example.com/feed.ics")
    ).toThrow();
  });

  it("parses single, UTC, all-day, and weekly RRULE VEVENT entries for target date", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:lec-1",
      "SUMMARY:Analisi Matematica II",
      "LOCATION:Edificio 3\\, Aula 3.1.2",
      "DTSTART;TZID=Europe/Rome:20261121T091500",
      "DTEND;TZID=Europe/Rome:20261121T111500",
      "RRULE:FREQ=WEEKLY;BYDAY=SA",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:utc-1",
      "SUMMARY:Call Progetto",
      "DTSTART:20261128T130000Z",
      "DTEND:20261128T140000Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:allday-1",
      "SUMMARY:Esame Scritto",
      "DTSTART;VALUE=DATE:20261128",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:other-day",
      "SUMMARY:Domenica",
      "DTSTART;TZID=Europe/Rome:20261129T100000",
      "DTEND;TZID=Europe/Rome:20261129T110000",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    // 2026-11-28 is a Saturday (SA)
    const events = parseIcsEventsForDate(ics, "2026-11-28", "PoliMi");
    expect(events).toHaveLength(3);

    const lecture = events.find((e) => e.summary === "Analisi Matematica II");
    expect(lecture).toBeDefined();
    expect(lecture?.startIso).toBe("2026-11-28T09:15:00+01:00");
    expect(lecture?.endIso).toBe("2026-11-28T11:15:00+01:00");
    expect(lecture?.location).toBe("Edificio 3, Aula 3.1.2");
    expect(lecture?.calendarName).toBe("PoliMi");
    expect(lecture?.source).toBe("ical");

    const utcCall = events.find((e) => e.summary === "Call Progetto");
    expect(utcCall?.startIso).toBe("2026-11-28T14:00:00+01:00");
    expect(utcCall?.endIso).toBe("2026-11-28T15:00:00+01:00");

    const allDay = events.find((e) => e.summary === "Esame Scritto");
    expect(allDay?.startIso).toBe("2026-11-28T00:00:00+01:00");
    expect(allDay?.endIso).toBe("2026-11-28T23:59:00+01:00");
  });
});

describe("To-Do & iCal API Routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
  });

  it("POST /api/todos creates a task and PATCH /api/todos/[id] toggles completion", async () => {
    const validId = "22222222-2222-4222-8222-222222222222";
    mockGetSupabaseAdminClient.mockReturnValue({
      from: () => ({
        insert: () => ({
          select: () => ({
            single: vi.fn().mockResolvedValue({
              data: {
                id: validId,
                title: "Studiare Sistemi",
                category: "STUDIO",
                priority: "HIGH",
                due_date: "2026-11-28",
                completed: false,
                completed_at: null,
                created_at: "2026-11-28T00:40:00Z",
              },
              error: null,
            }),
          }),
        }),
        update: () => ({
          eq: () => ({
            select: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: validId,
                  title: "Studiare Sistemi",
                  category: "STUDIO",
                  priority: "HIGH",
                  due_date: "2026-11-28",
                  completed: true,
                  completed_at: "2026-11-28T00:41:00Z",
                  created_at: "2026-11-28T00:40:00Z",
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    });

    const createRes = await createTodoPost(
      new Request("http://localhost:3000/api/todos", {
        method: "POST",
        body: JSON.stringify({
          title: "Studiare Sistemi",
          category: "STUDIO",
          priority: "HIGH",
          dueDate: "2026-11-28",
        }),
      })
    );
    expect(createRes.status).toBe(201);

    const patchRes = await patchTodoById(
      new Request(`http://localhost:3000/api/todos/${validId}`, {
        method: "PATCH",
        body: JSON.stringify({ completed: true }),
      }),
      { params: Promise.resolve({ id: validId }) }
    );
    expect(patchRes.status).toBe(200);
  });

  it("POST /api/ical-feeds rejects local SSRF URLs with 400", async () => {
    const res = await createIcalFeedPost(
      new Request("http://localhost:3000/api/ical-feeds", {
        method: "POST",
        body: JSON.stringify({
          name: "Locale",
          url: "http://127.0.0.1:9000/test.ics",
        }),
      })
    );
    expect(res.status).toBe(400);
  });
});
