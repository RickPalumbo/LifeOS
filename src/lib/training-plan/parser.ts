import OpenAI from "openai";
import { ParsedTrainingPlanSchema } from "@/lib/schemas/lifeos.schema";
import { shiftDateString } from "@/lib/time";
import {
  formatSecondsToPace,
  parsePaceToSeconds,
} from "@/lib/training-plan/pace";
import type {
  PlannedSessionType,
  WorkoutBlock,
} from "@/types/lifeos";

export interface ParsedPlanSessionInput {
  date: string;
  weekNumber: number;
  sessionType: PlannedSessionType;
  title: string;
  targetDistanceKm: number;
  targetDurationMin: number;
  targetPaceMinKm: string;
  blocks: WorkoutBlock[];
}

export interface ParsedTrainingPlanOutput {
  name: string;
  goal: string | null;
  sessions: ParsedPlanSessionInput[];
}

const DAY_NAME_OFFSET: ReadonlyArray<{ pattern: RegExp; offset: number }> = [
  { pattern: /\b(?:luned[iì]|lun|monday|mon)\b/i, offset: 0 },
  { pattern: /\b(?:marted[iì]|mar|tuesday|tue)\b/i, offset: 1 },
  { pattern: /\b(?:mercoled[iì]|mer|wednesday|wed)\b/i, offset: 2 },
  { pattern: /\b(?:gioved[iì]|gio|thursday|thu)\b/i, offset: 3 },
  { pattern: /\b(?:venerd[iì]|ven|friday|fri)\b/i, offset: 4 },
  { pattern: /\b(?:sabato|sab|saturday|sat)\b/i, offset: 5 },
  { pattern: /\b(?:domenica|dom|sunday|sun)\b/i, offset: 6 },
];

function getMondayAnchorOffset(startDate: string, targetDayOffset: number): number {
  const [y, m, d] = startDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
  const jsDay = dt.getUTCDay(); // 0=Sun, 1=Mon
  const startOffsetFromMon = jsDay === 0 ? 6 : jsDay - 1;
  const delta = targetDayOffset - startOffsetFromMon;
  return delta >= 0 ? delta : delta + 7;
}

function classifySessionType(text: string): PlannedSessionType {
  const lower = text.toLowerCase();
  if (/\b(?:riposo|rest|off|stop)\b/.test(lower)) {
    return "REST";
  }
  if (
    /\b(?:ripetute|intervalli|intervals|frazione|fartlek|\d+\s*[x×]\s*\d+)\b/.test(
      lower
    )
  ) {
    return "INTERVALS";
  }
  if (/\b(?:lungo|long\s*run|lunghissimo)\b/.test(lower)) {
    return "LONG_RUN";
  }
  if (/\b(?:tempo|medio|soglia|threshold|progressivo)\b/.test(lower)) {
    return "TEMPO";
  }
  if (/\b(?:qualit[àa]|ritmo\s*gara|mezza)\b/.test(lower)) {
    return "QUALITY_RUN";
  }
  if (/\b(?:recupero|rigenerante|recovery|mobilit[àa])\b/.test(lower)) {
    return "RECOVERY";
  }
  return "EASY_RUN";
}

function extractDistanceKm(text: string): number {
  const kmMatch = text.match(/(\d+(?:[.,]\d+)?)\s*km\b/i);
  if (kmMatch?.[1]) {
    return Number(kmMatch[1].replace(",", "."));
  }

  // Check interval notation e.g. "6x1000m" or "8 x 500 m"
  const repMatch = text.match(/(\d+)\s*[x×]\s*(\d+)\s*m\b/i);
  if (repMatch?.[1] && repMatch?.[2]) {
    const reps = Number(repMatch[1]);
    const meters = Number(repMatch[2]);
    // Include 3 km warmup/cooldown estimate when only reps are listed
    return Number(((reps * meters) / 1000 + 3).toFixed(1));
  }

  return 0;
}

function extractDurationMin(text: string, distanceKm: number, paceStr: string): number {
  const minMatch = text.match(/(\d+)\s*(?:min(?:uti)?|')\b/i);
  if (minMatch?.[1]) {
    return Number(minMatch[1]);
  }
  if (distanceKm > 0) {
    const paceSec = parsePaceToSeconds(paceStr) ?? 345;
    return Math.round((distanceKm * paceSec) / 60);
  }
  return 0;
}

function extractPace(text: string, sessionType: PlannedSessionType): string {
  const rangeMatch = text.match(
    /(\d{1,2}[:']\d{2})\s*[-–]\s*(\d{1,2}[:']\d{2})(?:\s*\/?\s*km)?/i
  );
  if (rangeMatch?.[1] && rangeMatch?.[2]) {
    const p1 = parsePaceToSeconds(rangeMatch[1]);
    const p2 = parsePaceToSeconds(rangeMatch[2]);
    if (p1 !== null && p2 !== null) {
      return formatSecondsToPace(Math.round((p1 + p2) / 2));
    }
  }

  const singleMatch = text.match(/(\d{1,2}[:']\d{2})(?:\s*\/?\s*km)?/i);
  if (singleMatch?.[1]) {
    const sec = parsePaceToSeconds(singleMatch[1]);
    if (sec !== null) {
      return formatSecondsToPace(sec);
    }
  }

  switch (sessionType) {
    case "REST":
      return "-";
    case "INTERVALS":
      return "5:00/km";
    case "TEMPO":
      return "5:15/km";
    case "QUALITY_RUN":
      return "5:25/km";
    case "LONG_RUN":
      return "5:45/km";
    case "RECOVERY":
      return "6:05/km";
    case "EASY_RUN":
      return "5:50/km";
  }
}

function buildStructuredBlocks(params: {
  rawLine: string;
  sessionType: PlannedSessionType;
  distanceKm: number;
  durationMin: number;
  pace: string;
}): WorkoutBlock[] {
  const { rawLine, sessionType, distanceKm, durationMin, pace } = params;
  if (sessionType === "REST") {
    return [];
  }

  if (sessionType === "INTERVALS") {
    const repMatch = rawLine.match(/(\d+)\s*[x×]\s*(\d+)\s*m\b/i);
    const repeat = repMatch?.[1] ? Number(repMatch[1]) : 6;
    const distMeters = repMatch?.[2] ? Number(repMatch[2]) : 1000;
    const intervalKm = Number((distMeters / 1000).toFixed(2));
    return [
      {
        label: "Riscaldamento facile + allunghi",
        phase: "WARMUP",
        distanceKm: 2,
        targetPaceMinKm: "6:00/km",
      },
      {
        label: `${repeat}x${distMeters}m passo target`,
        phase: "INTERVAL",
        repeat,
        distanceKm: intervalKm,
        targetPaceMinKm: pace,
      },
      {
        label: "Recupero attivo tra ripetute (2' jog)",
        phase: "RECOVERY",
        durationMin: 2,
        targetPaceMinKm: "6:20/km",
      },
      {
        label: "Defaticamento",
        phase: "COOLDOWN",
        distanceKm: 1.5,
        targetPaceMinKm: "6:05/km",
      },
    ];
  }

  if (sessionType === "TEMPO" || sessionType === "QUALITY_RUN") {
    const mainKm = Math.max(2, Number((distanceKm - 3).toFixed(1)));
    return [
      {
        label: "Riscaldamento progressivo",
        phase: "WARMUP",
        distanceKm: 2,
        targetPaceMinKm: "5:55/km",
      },
      {
        label: "Blocco centrale ritmo target",
        phase: "MAIN",
        distanceKm: distanceKm > 3 ? mainKm : distanceKm,
        targetPaceMinKm: pace,
      },
      {
        label: "Defaticamento",
        phase: "COOLDOWN",
        distanceKm: 1,
        targetPaceMinKm: "6:05/km",
      },
    ];
  }

  return [
    {
      label:
        sessionType === "LONG_RUN"
          ? "Lungo aerobico costante"
          : sessionType === "RECOVERY"
            ? "Corsa rigenerante leggera"
            : "Fondo aerobico facile",
      phase: "MAIN",
      ...(distanceKm > 0 ? { distanceKm } : {}),
      ...(durationMin > 0 ? { durationMin } : {}),
      targetPaceMinKm: pace,
    },
  ];
}

function parseExplicitDate(line: string): string | null {
  const isoMatch = line.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch?.[1]) return isoMatch[1];

  const euMatch = line.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  if (euMatch?.[1] && euMatch?.[2] && euMatch?.[3]) {
    return `${euMatch[3]}-${euMatch[2]}-${euMatch[1]}`;
  }
  return null;
}

function cleanSessionTitle(line: string): string {
  const stripped = line
    .replace(/^[-*•|\s]+/, "")
    .replace(/\*\*/g, "")
    .replace(/\|/g, " · ")
    .trim();
  if (stripped.length <= 120) return stripped;
  return `${stripped.slice(0, 117)}...`;
}

/**
 * Pure deterministic parser for Gemini-generated running plans (supports Italian/English
 * day headers, Week N sections, Markdown tables, bullet lists, and interval notation).
 */
export function parseGeminiPlanDeterministically(
  rawText: string,
  startDate: string,
  name?: string
): ParsedTrainingPlanOutput {
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^\|?[-:\s|]+\|?$/.test(l));

  let currentWeek = 1;
  let seqIndex = 0;
  const sessions: ParsedPlanSessionInput[] = [];
  const usedDates = new Set<string>();

  for (const line of lines) {
    const weekMatch = line.match(/\b(?:settimana|week)\s+(\d{1,2})\b/i);
    if (weekMatch?.[1] && line.length < 60 && !/\d+\s*km/i.test(line)) {
      currentWeek = Math.max(1, Number(weekMatch[1]));
      continue;
    }

    const explicitDate = parseExplicitDate(line);
    const dayEntry = DAY_NAME_OFFSET.find((entry) => entry.pattern.test(line));
    const looksLikeWorkoutLine =
      Boolean(explicitDate) ||
      Boolean(dayEntry) ||
      /\b(?:\d+(?:[.,]\d+)?\s*km|\d+\s*[x×]\s*\d+\s*m|riposo|rest)\b/i.test(
        line
      );

    if (!looksLikeWorkoutLine) continue;
    // Skip markdown table header rows
    if (/^\|?\s*(?:giorno|day)\s*\|/i.test(line)) continue;

    let sessionDate: string;
    if (explicitDate) {
      sessionDate = explicitDate;
    } else if (dayEntry) {
      const firstWeekOffset = getMondayAnchorOffset(startDate, dayEntry.offset);
      sessionDate = shiftDateString(
        startDate,
        firstWeekOffset + (currentWeek - 1) * 7
      );
    } else {
      sessionDate = shiftDateString(startDate, seqIndex);
    }

    while (usedDates.has(sessionDate)) {
      sessionDate = shiftDateString(sessionDate, 1);
    }
    usedDates.add(sessionDate);

    const sessionType = classifySessionType(line);
    const targetDistanceKm =
      sessionType === "REST" ? 0 : extractDistanceKm(line);
    const targetPaceMinKm = extractPace(line, sessionType);
    const targetDurationMin =
      sessionType === "REST"
        ? 0
        : extractDurationMin(line, targetDistanceKm, targetPaceMinKm);

    const title = cleanSessionTitle(line);
    const blocks = buildStructuredBlocks({
      rawLine: line,
      sessionType,
      distanceKm: targetDistanceKm,
      durationMin: targetDurationMin,
      pace: targetPaceMinKm,
    });

    sessions.push({
      date: sessionDate,
      weekNumber: currentWeek,
      sessionType,
      title,
      targetDistanceKm,
      targetDurationMin,
      targetPaceMinKm,
      blocks,
    });
    seqIndex += 1;
  }

  if (sessions.length === 0) {
    // Single-session fallback if user pasted an unstructured single workout note
    const sessionType = classifySessionType(rawText);
    const dist = sessionType === "REST" ? 0 : extractDistanceKm(rawText) || 8;
    const pace = extractPace(rawText, sessionType);
    const dur = extractDurationMin(rawText, dist, pace);
    sessions.push({
      date: startDate,
      weekNumber: 1,
      sessionType,
      title: cleanSessionTitle(rawText),
      targetDistanceKm: dist,
      targetDurationMin: dur,
      targetPaceMinKm: pace,
      blocks: buildStructuredBlocks({
        rawLine: rawText,
        sessionType,
        distanceKm: dist,
        durationMin: dur,
        pace,
      }),
    });
  }

  sessions.sort((a, b) => a.date.localeCompare(b.date));

  return {
    name: name?.trim() || "Piano Gemini Mezza Maratona",
    goal: "Mezza maratona sub-2h (~5:25/km)",
    sessions,
  };
}

/**
 * Parses a pasted Gemini training plan into structured sessions & workout blocks,
 * trying OpenRouter structured extraction first and falling back cleanly to the
 * deterministic parser if OpenRouter is unconfigured or rate-limited.
 */
export async function parseGeminiTrainingPlan(
  rawText: string,
  startDate: string,
  name?: string
): Promise<ParsedTrainingPlanOutput> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return parseGeminiPlanDeterministically(rawText, startDate, name);
  }

  const client = new OpenAI({
    baseURL: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
    apiKey,
    defaultHeaders: {
      "HTTP-Referer":
        process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
      "X-Title": "LifeOS",
    },
  });

  const models = [
    process.env.OPENROUTER_FALLBACK_MODEL || "google/gemma-4-31b-it:free",
    "google/gemma-4-26b-a4b-it:free",
    "nvidia/nemotron-3-ultra-550b-a55b:free",
  ];

  const prompt = [
    `Converti questo piano di allenamento in JSON valido con start_date=${startDate}.`,
    `Schema: {"name":"string","goal":"string|null","sessions":[{"date":"YYYY-MM-DD","weekNumber":1,"sessionType":"QUALITY_RUN|EASY_RUN|LONG_RUN|TEMPO|INTERVALS|RECOVERY|REST","title":"string","targetDistanceKm":8,"targetDurationMin":45,"targetPaceMinKm":"5:30/km","blocks":[{"label":"string","phase":"WARMUP|MAIN|INTERVAL|RECOVERY|COOLDOWN","repeat":1,"distanceKm":2,"durationMin":10,"targetPaceMinKm":"5:50/km"}]}]}.`,
    "Rispondi SOLO con JSON valido, senza testo extra.",
    rawText,
  ].join("\n\n");

  for (const model of models) {
    try {
      const response = await client.chat.completions.create({
        model,
        temperature: 0.1,
        messages: [{ role: "user", content: prompt }],
      });

      const raw = (response.choices[0]?.message?.content ?? "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      const first = raw.indexOf("{");
      const last = raw.lastIndexOf("}");
      const jsonText = first !== -1 && last > first ? raw.slice(first, last + 1) : raw;

      const parsedJson: unknown = JSON.parse(jsonText);
      const validated = ParsedTrainingPlanSchema.safeParse(parsedJson);
      if (validated.success) {
        return {
          name: name?.trim() || validated.data.name,
          goal: validated.data.goal,
          sessions: validated.data.sessions.sort((a, b) =>
            a.date.localeCompare(b.date)
          ),
        };
      }
    } catch {
      continue;
    }
  }

  return parseGeminiPlanDeterministically(rawText, startDate, name);
}
