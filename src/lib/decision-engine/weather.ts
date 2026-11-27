import {
  buildRomeIso,
  getRomeHourMinute,
  getTodayDateString,
  toRomeIso,
} from "@/lib/time";
import type { WeatherHourlyPoint, WeatherSummary } from "@/types/lifeos";

const DEFAULT_LATITUDE = 45.4781;
const DEFAULT_LONGITUDE = 9.2277;
const DEFAULT_LOCATION_NAME = "Milano - Città Studi";

interface OpenMeteoHourlyPayload {
  time?: unknown;
  temperature_2m?: unknown;
  precipitation_probability?: unknown;
  weathercode?: unknown;
}

interface OpenMeteoResponsePayload {
  hourly?: OpenMeteoHourlyPayload;
}

/**
 * Maps a WMO weather interpretation code to a concise Italian label.
 */
export function mapWmoWeatherCode(code: number): string {
  if (code === 0) return "Sereno";
  if (code === 1 || code === 2) return "Poco nuvoloso";
  if (code === 3) return "Nuvoloso";
  if (code === 45 || code === 48) return "Nebbia";
  if (code >= 51 && code <= 57) return "Pioggerella";
  if (code >= 61 && code <= 67) return "Pioggia";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Neve";
  if (code >= 80 && code <= 82) return "Rovesci";
  if (code === 95 || code === 96 || code === 99) return "Temporale";
  return "Nuvoloso";
}

function buildFallbackWeather(
  latitude: number,
  longitude: number
): WeatherSummary {
  return {
    locationName: DEFAULT_LOCATION_NAME,
    latitude,
    longitude,
    currentTempC: 12,
    minTempC: 12,
    maxTempC: 12,
    maxRainProbability: 0,
    summaryLabel: "Dati meteo non disponibili",
    hourly: [],
  };
}

function getCoordinates(): { latitude: number; longitude: number } {
  const parsedLat = Number(process.env.DEFAULT_LATITUDE);
  const parsedLon = Number(process.env.DEFAULT_LONGITUDE);
  return {
    latitude: Number.isFinite(parsedLat) && process.env.DEFAULT_LATITUDE
      ? parsedLat
      : DEFAULT_LATITUDE,
    longitude: Number.isFinite(parsedLon) && process.env.DEFAULT_LONGITUDE
      ? parsedLon
      : DEFAULT_LONGITUDE,
  };
}

function pickSummaryLabel(hourly: WeatherHourlyPoint[]): string {
  if (hourly.length === 0) {
    return "Dati meteo non disponibili";
  }
  const wettest = hourly.reduce((prev, curr) =>
    curr.precipitationProbability > prev.precipitationProbability ? curr : prev
  );
  if (wettest.precipitationProbability >= 50) {
    return wettest.weatherLabel;
  }
  const midday =
    hourly.find((point) => getRomeHourMinute(point.timeIso).hour === 12) ??
    hourly[Math.floor(hourly.length / 2)]!;
  return midday.weatherLabel;
}

/**
 * Fetches hourly weather forecast for Milano (Città Studi) on the given YYYY-MM-DD date.
 * Gracefully returns a clearly labeled fallback summary on network errors or timeouts.
 */
export async function fetchMilanoWeather(
  date: string
): Promise<WeatherSummary> {
  const { latitude, longitude } = getCoordinates();
  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${encodeURIComponent(String(latitude))}` +
    `&longitude=${encodeURIComponent(String(longitude))}` +
    `&hourly=temperature_2m,precipitation_probability,weathercode` +
    `&timezone=Europe%2FRome&forecast_days=2`;

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });

    if (!response.ok) {
      return buildFallbackWeather(latitude, longitude);
    }

    const data = (await response.json()) as OpenMeteoResponsePayload;
    const hourlyRaw = data.hourly;
    if (
      !hourlyRaw ||
      !Array.isArray(hourlyRaw.time) ||
      !Array.isArray(hourlyRaw.temperature_2m) ||
      !Array.isArray(hourlyRaw.precipitation_probability) ||
      !Array.isArray(hourlyRaw.weathercode)
    ) {
      return buildFallbackWeather(latitude, longitude);
    }

    const hourlyPoints: WeatherHourlyPoint[] = [];
    const prefix = `${date}T`;

    for (let i = 0; i < hourlyRaw.time.length; i += 1) {
      const rawTime = hourlyRaw.time[i];
      if (typeof rawTime !== "string" || !rawTime.startsWith(prefix)) {
        continue;
      }

      const hourPart = Number(rawTime.slice(11, 13));
      const minutePart = Number(rawTime.slice(14, 16));
      if (!Number.isInteger(hourPart) || !Number.isInteger(minutePart)) {
        continue;
      }

      const rawTemp = Number(hourlyRaw.temperature_2m[i]);
      const rawRain = Number(hourlyRaw.precipitation_probability[i]);
      const rawCode = Number(hourlyRaw.weathercode[i]);

      if (
        !Number.isFinite(rawTemp) ||
        !Number.isFinite(rawRain) ||
        !Number.isFinite(rawCode)
      ) {
        continue;
      }

      const timeIso = buildRomeIso(date, hourPart, minutePart, 0);
      hourlyPoints.push({
        timeIso,
        temperatureC: Number(rawTemp.toFixed(1)),
        precipitationProbability: Math.round(Math.min(100, Math.max(0, rawRain))),
        weatherCode: Math.round(rawCode),
        weatherLabel: mapWmoWeatherCode(Math.round(rawCode)),
      });
    }

    if (hourlyPoints.length === 0) {
      return buildFallbackWeather(latitude, longitude);
    }

    const temps = hourlyPoints.map((p) => p.temperatureC);
    const minTempC = Math.min(...temps);
    const maxTempC = Math.max(...temps);
    const maxRainProbability = Math.max(
      ...hourlyPoints.map((p) => p.precipitationProbability)
    );

    const todayStr = getTodayDateString();
    const targetHour =
      date === todayStr
        ? getRomeHourMinute(toRomeIso(new Date())).hour
        : 12;

    const currentPoint =
      hourlyPoints.find(
        (point) => getRomeHourMinute(point.timeIso).hour === targetHour
      ) ??
      hourlyPoints[Math.floor(hourlyPoints.length / 2)]!;

    return {
      locationName: DEFAULT_LOCATION_NAME,
      latitude,
      longitude,
      currentTempC: currentPoint.temperatureC,
      minTempC,
      maxTempC,
      maxRainProbability,
      summaryLabel: pickSummaryLabel(hourlyPoints),
      hourly: hourlyPoints,
    };
  } catch {
    return buildFallbackWeather(latitude, longitude);
  }
}
