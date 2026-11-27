import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { buildRomeIso, toRomeIso } from "@/lib/time";
import type { CalendarEventSummary, IcalFeedRow } from "@/types/lifeos";

const WEEKDAY_BY_INDEX = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower.endsWith(".local")
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local ranges
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }

  return false;
}

/**
 * Converts webcal:// to https://, validates http/https scheme, and rejects
 * loopback or private network hosts to prevent SSRF.
 */
export function normalizeAndValidateIcalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const normalized = trimmed.replace(/^webcal:\/\//i, "https://");

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("URL iCalendar non valido.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Sono supportati solo URL http://, https:// o webcal://.");
  }

  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error("URL iCalendar su host locale o rete privata non consentito.");
  }

  return parsed.toString();
}

function unfoldIcsLines(icsText: string): string[] {
  const rawLines = icsText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const unfolded: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, " ")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .trim();
}

interface ParsedIcsDate {
  dateStr: string;
  isAllDay: boolean;
  epochMs: number;
  hours: number;
  minutes: number;
  seconds: number;
}

function parseIcsDateValue(rawVal: string): ParsedIcsDate | null {
  const val = rawVal.trim();

  // All-day date: YYYYMMDD
  const dateOnlyMatch = val.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnlyMatch) {
    const y = Number(dateOnlyMatch[1]);
    const m = Number(dateOnlyMatch[2]);
    const d = Number(dateOnlyMatch[3]);
    const dateStr = `${dateOnlyMatch[1]}-${dateOnlyMatch[2]}-${dateOnlyMatch[3]}`;
    const epochMs = new Date(buildRomeIso(dateStr, 0, 0, 0)).getTime();
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
      return null;
    }
    return {
      dateStr,
      isAllDay: true,
      epochMs,
      hours: 0,
      minutes: 0,
      seconds: 0,
    };
  }

  // DateTime: YYYYMMDDTHHMMSS(Z)?
  const dtMatch = val.match(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/
  );
  if (!dtMatch) {
    return null;
  }

  const yearStr = dtMatch[1]!;
  const monthStr = dtMatch[2]!;
  const dayStr = dtMatch[3]!;
  const hh = Number(dtMatch[4]);
  const mm = Number(dtMatch[5]);
  const ss = Number(dtMatch[6]);
  const isUtc = dtMatch[7] === "Z";

  if (isUtc) {
    const utcDate = new Date(
      Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr), hh, mm, ss)
    );
    const romeIso = toRomeIso(utcDate);
    const romeDateStr = romeIso.slice(0, 10);
    return {
      dateStr: romeDateStr,
      isAllDay: false,
      epochMs: utcDate.getTime(),
      hours: Number(romeIso.slice(11, 13)),
      minutes: Number(romeIso.slice(14, 16)),
      seconds: Number(romeIso.slice(17, 19)),
    };
  }

  const localDateStr = `${yearStr}-${monthStr}-${dayStr}`;
  const romeIso = buildRomeIso(localDateStr, hh, mm, ss);
  return {
    dateStr: localDateStr,
    isAllDay: false,
    epochMs: new Date(romeIso).getTime(),
    hours: hh,
    minutes: mm,
    seconds: ss,
  };
}

function parseIsoDurationMs(rawDuration: string): number | null {
  const match = rawDuration
    .trim()
    .match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!match) return null;
  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const mins = Number(match[3] ?? 0);
  const secs = Number(match[4] ?? 0);
  const totalMs = (((days * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
  return totalMs > 0 ? totalMs : null;
}

function getWeekdayCode(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
  return WEEKDAY_BY_INDEX[dt.getUTCDay()] ?? "MO";
}

function parseRRuleParts(rrule: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of rrule.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx > 0) {
      result[part.slice(0, eqIdx).toUpperCase()] = part
        .slice(eqIdx + 1)
        .toUpperCase();
    }
  }
  return result;
}

interface RawVEvent {
  uid?: string;
  summary?: string;
  location?: string;
  dtstart?: string;
  dtend?: string;
  duration?: string;
  rrule?: string;
  exdates: string[];
}

/**
 * Parses an iCalendar (.ics) document and returns all events occurring on `date` (YYYY-MM-DD, Europe/Rome),
 * supporting UTC/local/all-day dates and weekly recurring events (RRULE:FREQ=WEEKLY).
 */
export function parseIcsEventsForDate(
  icsText: string,
  date: string,
  feedName: string
): CalendarEventSummary[] {
  const lines = unfoldIcsLines(icsText);
  const rawEvents: RawVEvent[] = [];
  let current: RawVEvent | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "BEGIN:VEVENT") {
      current = { exdates: [] };
      continue;
    }
    if (trimmed === "END:VEVENT") {
      if (current) {
        rawEvents.push(current);
        current = null;
      }
      continue;
    }
    if (!current) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;

    const propKeyRaw = line.slice(0, colonIdx);
    const propVal = line.slice(colonIdx + 1).trim();
    const propName = (propKeyRaw.split(";")[0] ?? "").toUpperCase();

    switch (propName) {
      case "UID":
        current.uid = propVal;
        break;
      case "SUMMARY":
        current.summary = unescapeIcsText(propVal);
        break;
      case "LOCATION":
        current.location = unescapeIcsText(propVal);
        break;
      case "DTSTART":
        current.dtstart = propVal;
        break;
      case "DTEND":
        current.dtend = propVal;
        break;
      case "DURATION":
        current.duration = propVal;
        break;
      case "RRULE":
        current.rrule = propVal;
        break;
      case "EXDATE":
        for (const item of propVal.split(",")) {
          const parsedEx = parseIcsDateValue(item);
          if (parsedEx) {
            current.exdates.push(parsedEx.dateStr);
          }
        }
        break;
      default:
        break;
    }
  }

  const results: CalendarEventSummary[] = [];
  const targetWeekday = getWeekdayCode(date);

  for (let i = 0; i < rawEvents.length; i += 1) {
    const ev = rawEvents[i]!;
    if (!ev.dtstart) continue;

    const parsedStart = parseIcsDateValue(ev.dtstart);
    if (!parsedStart) continue;

    const parsedEnd = ev.dtend ? parseIcsDateValue(ev.dtend) : null;
    const durationMs =
      parsedEnd && parsedEnd.epochMs > parsedStart.epochMs
        ? parsedEnd.epochMs - parsedStart.epochMs
        : (ev.duration ? parseIsoDurationMs(ev.duration) : null) ??
          (parsedStart.isAllDay ? 24 * 60 * 60_000 : 60 * 60_000);

    let occursOnDate = false;
    if (parsedStart.dateStr === date) {
      occursOnDate = true;
    } else if (ev.rrule && parsedStart.dateStr < date) {
      const rrule = parseRRuleParts(ev.rrule);
      if (rrule.FREQ === "WEEKLY") {
        const untilParsed = rrule.UNTIL ? parseIcsDateValue(rrule.UNTIL) : null;
        const withinUntil = !untilParsed || date <= untilParsed.dateStr;
        const byDays = rrule.BYDAY
          ? rrule.BYDAY.split(",").map((d) => d.replace(/^[+-]?\d+/, ""))
          : [getWeekdayCode(parsedStart.dateStr)];

        if (withinUntil && byDays.includes(targetWeekday)) {
          const interval = Math.max(1, Number(rrule.INTERVAL ?? "1") || 1);
          if (interval === 1) {
            occursOnDate = true;
          } else {
            const startUtc = Date.parse(`${parsedStart.dateStr}T00:00:00Z`);
            const targetUtc = Date.parse(`${date}T00:00:00Z`);
            const diffWeeks = Math.round(
              (targetUtc - startUtc) / (7 * 24 * 60 * 60_000)
            );
            occursOnDate = diffWeeks >= 0 && diffWeeks % interval === 0;
          }
        }
      }
    }

    if (!occursOnDate || ev.exdates.includes(date)) {
      continue;
    }

    const startIso = parsedStart.isAllDay
      ? buildRomeIso(date, 0, 0, 0)
      : buildRomeIso(
          date,
          parsedStart.hours,
          parsedStart.minutes,
          parsedStart.seconds
        );

    const endIso = parsedStart.isAllDay
      ? buildRomeIso(date, 23, 59, 0)
      : toRomeIso(new Date(new Date(startIso).getTime() + durationMs));

    const summary = ev.summary || "(Evento iCal)";
    results.push({
      id: `ical-${ev.uid ?? i}-${date}`,
      summary,
      startIso,
      endIso,
      ...(ev.location ? { location: ev.location } : {}),
      isLifeOS: summary.startsWith("[LifeOS]"),
      calendarName: feedName,
      source: "ical",
    });
  }

  return results;
}

/**
 * Fetches and parses all enabled iCalendar (.ics) feeds stored in Supabase for the given date.
 * Returns an empty array if Supabase is unconfigured or if individual feeds fail.
 */
export async function fetchAllIcalFeedEventsForDate(
  date: string
): Promise<CalendarEventSummary[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  try {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("ical_feeds")
      .select("*")
      .eq("enabled", true);

    if (error || !data || data.length === 0) {
      return [];
    }

    const feeds = data as IcalFeedRow[];
    const settled = await Promise.allSettled(
      feeds.map(async (feed) => {
        const safeUrl = normalizeAndValidateIcalUrl(feed.url);
        const res = await fetch(safeUrl, {
          signal: AbortSignal.timeout(5000),
          cache: "no-store",
        });
        if (!res.ok) {
          return [] as CalendarEventSummary[];
        }
        const text = await res.text();
        return parseIcsEventsForDate(text, date, feed.name);
      })
    );

    const merged: CalendarEventSummary[] = [];
    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        merged.push(...outcome.value);
      }
    }
    return merged;
  } catch {
    return [];
  }
}
