const DEFAULT_TIMEZONE = "Europe/Rome";

export function getUserTimeZone(): string {
  return process.env.USER_TIMEZONE || DEFAULT_TIMEZONE;
}

/**
 * Returns YYYY-MM-DD formatted in the user's timezone (default Europe/Rome).
 */
export function getTodayDateString(now: Date = new Date()): string {
  const tz = getUserTimeZone();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

/**
 * Shifts a YYYY-MM-DD string by deltaDays using calendar UTC math (safe across DST).
 */
export function shiftDateString(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split("-").map(Number);
  const year = parts[0] ?? 2026;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

/**
 * Resolves the UTC offset string (e.g. "+01:00" or "+02:00") for Europe/Rome on a given date.
 */
export function getRomeOffsetForDate(dateStr: string, hour = 12): string {
  const tz = getUserTimeZone();
  const parts = dateStr.split("-").map(Number);
  const year = parts[0] ?? 2026;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const probe = new Date(Date.UTC(year, month - 1, day, hour, 0, 0));

  const offsetParts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    timeZoneName: "longOffset",
  }).formatToParts(probe);

  const tzPart = offsetParts.find((p) => p.type === "timeZoneName")?.value ?? "";
  const match = tzPart.match(/GMT([+-]\d{2}:\d{2})/);
  if (match && match[1]) {
    return match[1];
  }
  return "+01:00";
}

/**
 * Builds an ISO-8601 string with explicit Europe/Rome offset for local wall-clock hours/minutes.
 */
export function buildRomeIso(
  dateStr: string,
  hours: number,
  minutes: number,
  seconds = 0
): string {
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  const offset = getRomeOffsetForDate(dateStr, hours);
  return `${dateStr}T${hh}:${mm}:${ss}${offset}`;
}

/**
 * Converts a Date object into an ISO-8601 string in Europe/Rome timezone.
 */
export function toRomeIso(date: Date): string {
  const tz = getUserTimeZone();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "00";

  const year = lookup("year");
  const month = lookup("month");
  const day = lookup("day");
  const rawHour = lookup("hour");
  const hour = rawHour === "24" ? "00" : rawHour;
  const minute = lookup("minute");
  const second = lookup("second");
  const dateStr = `${year}-${month}-${day}`;
  const offset = getRomeOffsetForDate(dateStr, Number(hour));

  return `${dateStr}T${hour}:${minute}:${second}${offset}`;
}

/**
 * Adds minutes to an ISO datetime string and returns an ISO string in Europe/Rome.
 */
export function addMinutesIso(iso: string, minutes: number): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO timestamp: ${iso}`);
  }
  return toRomeIso(new Date(ms + minutes * 60_000));
}

/**
 * Extracts HH:MM in Europe/Rome from an ISO datetime string.
 */
export function formatTimeHHMM(iso: string): string {
  const tz = getUserTimeZone();
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return "--:--";
  }
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

/**
 * Returns the hour (0-23) and minute (0-59) in Europe/Rome for an ISO timestamp.
 */
export function getRomeHourMinute(iso: string): { hour: number; minute: number } {
  const tz = getUserTimeZone();
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const hourVal = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minVal = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return { hour: hourVal === 24 ? 0 : hourVal, minute: minVal };
}
