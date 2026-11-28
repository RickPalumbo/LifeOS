/**
 * Parses a pace string such as "5:25/km", "5'25\"", or a range "5:20-5:30/km"
 * into integer seconds per kilometer (returning the midpoint for ranges).
 */
export function parsePaceToSeconds(
  paceStr: string | null | undefined
): number | null {
  if (!paceStr) return null;
  const cleaned = paceStr.trim();
  if (!cleaned || cleaned === "-") return null;

  const matches = [...cleaned.matchAll(/(\d{1,2})[:'](\d{2})/g)];
  if (matches.length === 0) return null;

  const values: number[] = [];
  for (const m of matches) {
    const mins = Number(m[1]);
    const secs = Number(m[2]);
    if (
      Number.isInteger(mins) &&
      Number.isInteger(secs) &&
      mins >= 2 &&
      mins <= 15 &&
      secs >= 0 &&
      secs < 60
    ) {
      values.push(mins * 60 + secs);
    }
  }

  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Math.round(sum / values.length);
}

/**
 * Formats integer seconds per km into "M:SS/km".
 */
export function formatSecondsToPace(secPerKm: number): string {
  const clamped = Math.max(150, Math.min(900, Math.round(secPerKm)));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, "0")}/km`;
}

/**
 * Computes average pace (seconds per km) from distance (km) and duration (minutes).
 */
export function computeWorkoutPaceSecPerKm(
  distanceKm: number,
  durationMin: number
): number | null {
  if (distanceKm <= 0.2 || durationMin <= 0) return null;
  return Math.round((durationMin * 60) / distanceKm);
}
