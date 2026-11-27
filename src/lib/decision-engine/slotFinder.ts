import { fetchMilanoWeather } from "@/lib/decision-engine/weather";
import { getTodayEvents } from "@/lib/google-calendar";
import {
  buildRomeIso,
  getRomeHourMinute,
  getTodayDateString,
  toRomeIso,
} from "@/lib/time";
import type {
  CalendarEventSummary,
  CandidateSlot,
  WeatherSummary,
} from "@/types/lifeos";

const SLOT_DURATION_MIN = 75;
const SLOT_DURATION_MS = SLOT_DURATION_MIN * 60_000;
const SLOT_STEP_MS = 30 * 60_000;

interface TimeInterval {
  startMs: number;
  endMs: number;
}

function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  const merged: TimeInterval[] = [{ ...sorted[0]! }];

  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (current.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, current.endMs);
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}

function findFreeGaps(
  startMs: number,
  endMs: number,
  busyIntervals: TimeInterval[]
): TimeInterval[] {
  if (endMs - startMs < SLOT_DURATION_MS) {
    return [];
  }

  const clampedBusy: TimeInterval[] = [];
  for (const interval of busyIntervals) {
    const s = Math.max(startMs, interval.startMs);
    const e = Math.min(endMs, interval.endMs);
    if (e > s) {
      clampedBusy.push({ startMs: s, endMs: e });
    }
  }

  const merged = mergeIntervals(clampedBusy);
  const gaps: TimeInterval[] = [];
  let cursor = startMs;

  for (const busy of merged) {
    if (busy.startMs - cursor >= SLOT_DURATION_MS) {
      gaps.push({ startMs: cursor, endMs: busy.startMs });
    }
    cursor = Math.max(cursor, busy.endMs);
  }

  if (endMs - cursor >= SLOT_DURATION_MS) {
    gaps.push({ startMs: cursor, endMs: endMs });
  }

  return gaps;
}

function lookupWeatherForHour(
  weather: WeatherSummary,
  hour: number
): {
  temperatureC: number;
  precipitationProbability: number;
  weatherCode: number;
  weatherLabel: string;
} {
  const match = weather.hourly.find(
    (point) => getRomeHourMinute(point.timeIso).hour === hour
  );
  if (match) {
    return {
      temperatureC: match.temperatureC,
      precipitationProbability: match.precipitationProbability,
      weatherCode: match.weatherCode,
      weatherLabel: match.weatherLabel,
    };
  }
  return {
    temperatureC: weather.currentTempC,
    precipitationProbability: weather.maxRainProbability,
    weatherCode: 3,
    weatherLabel: weather.summaryLabel,
  };
}

/**
 * Pure deterministic slot finder operating on pre-fetched calendar events,
 * digestive lock, and weather data.
 */
export function findCandidateSlotsFromInputs(params: {
  date: string;
  existingEvents: CalendarEventSummary[];
  digestiveLockUntil: string | null;
  weather: WeatherSummary;
  nowIso?: string;
}): CandidateSlot[] {
  const { date, existingEvents, digestiveLockUntil, weather, nowIso } = params;

  const windowStartMs = new Date(buildRomeIso(date, 7, 0, 0)).getTime();
  const windowEndMs = new Date(buildRomeIso(date, 21, 30, 0)).getTime();

  let earliestStartMs = windowStartMs;

  if (digestiveLockUntil) {
    const lockMs = new Date(digestiveLockUntil).getTime();
    if (!Number.isNaN(lockMs)) {
      earliestStartMs = Math.max(earliestStartMs, lockMs);
    }
  }

  if (nowIso) {
    const nowDate = new Date(nowIso);
    const nowMs = nowDate.getTime();
    if (!Number.isNaN(nowMs) && getTodayDateString(nowDate) === date) {
      earliestStartMs = Math.max(earliestStartMs, nowMs);
    }
  }

  const busyIntervals: TimeInterval[] = [];
  for (const evt of existingEvents) {
    const startMs = new Date(evt.startIso).getTime();
    const endMs = new Date(evt.endIso).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      busyIntervals.push({ startMs, endMs });
    }
  }

  const freeGaps = findFreeGaps(earliestStartMs, windowEndMs, busyIntervals);
  if (freeGaps.length === 0) {
    return [];
  }

  const mealWindows: TimeInterval[] = [
    {
      startMs: new Date(buildRomeIso(date, 12, 30, 0)).getTime(),
      endMs: new Date(buildRomeIso(date, 13, 30, 0)).getTime(),
    },
    {
      startMs: new Date(buildRomeIso(date, 20, 0, 0)).getTime(),
      endMs: new Date(buildRomeIso(date, 21, 0, 0)).getTime(),
    },
  ];

  const candidateStartMsSet = new Set<number>();
  for (const gap of freeGaps) {
    for (
      let cursor = gap.startMs;
      cursor + SLOT_DURATION_MS <= gap.endMs;
      cursor += SLOT_STEP_MS
    ) {
      candidateStartMsSet.add(cursor);
    }
    // Also consider starting immediately after a meal window ends if inside this gap
    for (const meal of mealWindows) {
      if (
        meal.endMs >= gap.startMs &&
        meal.endMs + SLOT_DURATION_MS <= gap.endMs
      ) {
        candidateStartMsSet.add(meal.endMs);
      }
    }
  }

  const rawSlots = [...candidateStartMsSet]
    .sort((a, b) => a - b)
    .map((slotStartMs) => {
      const slotEndMs = slotStartMs + SLOT_DURATION_MS;
      const startIso = toRomeIso(new Date(slotStartMs));
      const endIso = toRomeIso(new Date(slotEndMs));
      const { hour } = getRomeHourMinute(startIso);
      const isDaylight = hour >= 7 && hour < 18;
      const overlapsMealWindow = mealWindows.some(
        (meal) => slotStartMs < meal.endMs && slotEndMs > meal.startMs
      );
      const slotWeather = lookupWeatherForHour(weather, hour);

      return {
        startIso,
        endIso,
        durationMin: SLOT_DURATION_MIN,
        temperatureC: slotWeather.temperatureC,
        precipitationProbability: slotWeather.precipitationProbability,
        weatherCode: slotWeather.weatherCode,
        weatherLabel: slotWeather.weatherLabel,
        isDaylight,
        overlapsMealWindow,
      };
    });

  const nonMealSlots = rawSlots.filter((slot) => !slot.overlapsMealWindow);
  const pool = nonMealSlots.length > 0 ? nonMealSlots : rawSlots;
  const hasDaylightSlot = pool.some((slot) => slot.isDaylight);

  const scoredSlots: CandidateSlot[] = pool.map((slot) => {
    let score = 95;

    if (slot.temperatureC >= 8 && slot.temperatureC <= 18) {
      score += 5;
    }

    if (slot.precipitationProbability > 60) {
      score -= 40;
    } else if (slot.precipitationProbability > 30) {
      score -= 15;
    }

    if (!slot.isDaylight && hasDaylightSlot) {
      score -= 25;
    }

    if (slot.overlapsMealWindow) {
      score -= 30;
    }

    return {
      ...slot,
      score: Math.min(100, Math.max(0, Math.round(score))),
    };
  });

  return scoredSlots
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.startIso.localeCompare(b.startIso);
    })
    .slice(0, 5);
}

/**
 * Fetches Google Calendar events and Milano weather in parallel and computes
 * the top 5 ranked candidate run slots for the given date.
 */
export async function findCandidateSlotsForDate(
  date: string,
  digestiveLockUntil: string | null
): Promise<{
  candidateSlots: CandidateSlot[];
  weatherSummary: WeatherSummary;
  calendarConnected: boolean;
  existingCalendarEvents: CalendarEventSummary[];
}> {
  const [calendarResult, weatherSummary] = await Promise.all([
    getTodayEvents(date),
    fetchMilanoWeather(date),
  ]);

  const candidateSlots = findCandidateSlotsFromInputs({
    date,
    existingEvents: calendarResult.events,
    digestiveLockUntil,
    weather: weatherSummary,
    nowIso: toRomeIso(new Date()),
  });

  return {
    candidateSlots,
    weatherSummary,
    calendarConnected: calendarResult.connected,
    existingCalendarEvents: calendarResult.events,
  };
}
