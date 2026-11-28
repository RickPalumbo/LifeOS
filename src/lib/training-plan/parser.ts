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
  WorkoutBlockPhase,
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
  { pattern: /(?:^|[\s*|•#-])(?:luned[iì]|lun|monday|mon)(?=$|[\s:,–—-])/i, offset: 0 },
  { pattern: /(?:^|[\s*|•#-])(?:marted[iì]|mar|tuesday|tue)(?=$|[\s:,–—-])/i, offset: 1 },
  { pattern: /(?:^|[\s*|•#-])(?:mercoled[iì]|mer|wednesday|wed)(?=$|[\s:,–—-])/i, offset: 2 },
  { pattern: /(?:^|[\s*|•#-])(?:gioved[iì]|gio|thursday|thu)(?=$|[\s:,–—-])/i, offset: 3 },
  { pattern: /(?:^|[\s*|•#-])(?:venerd[iì]|ven|friday|fri)(?=$|[\s:,–—-])/i, offset: 4 },
  { pattern: /(?:^|[\s*|•#-])(?:sabato|sab|saturday|sat)(?=$|[\s:,–—-])/i, offset: 5 },
  { pattern: /(?:^|[\s*|•#-])(?:domenica|dom|sunday|sun)(?=$|[\s:,–—-])/i, offset: 6 },
];

const ITALIAN_MONTHS: ReadonlyArray<{ regex: RegExp; month: number }> = [
  { regex: /^gen(?:naio)?$/i, month: 1 },
  { regex: /^feb(?:braio)?$/i, month: 2 },
  { regex: /^mar(?:zo)?$/i, month: 3 },
  { regex: /^apr(?:ile)?$/i, month: 4 },
  { regex: /^mag(?:gio)?$/i, month: 5 },
  { regex: /^giu(?:gno)?$/i, month: 6 },
  { regex: /^lug(?:lio)?$/i, month: 7 },
  { regex: /^ago(?:sto)?$/i, month: 8 },
  { regex: /^set(?:tembre)?$/i, month: 9 },
  { regex: /^ott(?:obre)?$/i, month: 10 },
  { regex: /^nov(?:embre)?$/i, month: 11 },
  { regex: /^dic(?:embre)?$/i, month: 12 },
];

function getMondayAnchorOffset(startDate: string, targetDayOffset: number): number {
  const [y, m, d] = startDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
  const jsDay = dt.getUTCDay(); // 0=Sun, 1=Mon
  const startOffsetFromMon = jsDay === 0 ? 6 : jsDay - 1;
  const delta = targetDayOffset - startOffsetFromMon;
  return delta >= 0 ? delta : delta + 7;
}

function defaultPaceForType(sessionType: PlannedSessionType): string {
  switch (sessionType) {
    case "REST":
      return "-";
    case "INTERVALS":
      return "5:15/km";
    case "TEMPO":
      return "5:35/km";
    case "QUALITY_RUN":
      return "5:30/km";
    case "LONG_RUN":
      return "6:05/km";
    case "RECOVERY":
      return "6:15/km";
    case "EASY_RUN":
      return "6:05/km";
  }
}

function classifySessionType(text: string): PlannedSessionType {
  const lower = text.toLowerCase();
  if (/\b(?:riposo|rest|off|stop)\b/.test(lower)) {
    return "REST";
  }
  if (
    /\b(?:ripetute|intervalli|intervals|frazione|fartlek|\d+\s*[x×]\s*\d+|richiamo\s+ritmo)\b/.test(
      lower
    )
  ) {
    return "INTERVALS";
  }
  if (/\b(?:scarico|recupero|rigenerante|recovery)\b|mobilit[àa](?=$|[\s:,.-])/i.test(lower)) {
    return "RECOVERY";
  }
  if (/\b(?:lungo|long\s*run|lunghissimo)\b/.test(lower)) {
    return "LONG_RUN";
  }
  if (/\b(?:tempo|medio|soglia|threshold|progressivo)\b/.test(lower)) {
    return "TEMPO";
  }
  if (
    /\b(?:gara|stramilano|half\s*marathon|test\s+\d+|ritmo\s*gara|mezza)\b|qualit[àa](?=$|[\s:,.-])/i.test(
      lower
    )
  ) {
    return "QUALITY_RUN";
  }
  return "EASY_RUN";
}

function extractDistanceKm(text: string): number {
  const kmMatch = text.match(/(\d+(?:[.,]\d+)?)\s*km\b/i);
  if (kmMatch?.[1]) {
    return Number(kmMatch[1].replace(",", "."));
  }

  const mMatch = text.match(/(\d+(?:[.,]\d+)?)\s*m\b(?!\s*\/?\s*km)/i);
  if (mMatch?.[1] && !/\bmin\b/i.test(mMatch[0])) {
    const meters = Number(mMatch[1].replace(",", "."));
    if (meters >= 100) {
      return Number((meters / 1000).toFixed(2));
    }
  }

  const repMatch = text.match(/(\d+)\s*[x×]\s*(\d+)\s*m\b/i);
  if (repMatch?.[1] && repMatch?.[2]) {
    const reps = Number(repMatch[1]);
    const meters = Number(repMatch[2]);
    return Number(((reps * meters) / 1000 + 3).toFixed(1));
  }

  return 0;
}

function extractDurationMin(
  text: string,
  distanceKm: number,
  paceStr: string
): number {
  // Support 1'30" -> 1.5 min, 2' -> 2 min, 45 min -> 45 min
  const minSecMatch = text.match(/(\d{1,2})['′](\d{2})["″]/);
  if (minSecMatch?.[1] && minSecMatch?.[2]) {
    return Number(
      (Number(minSecMatch[1]) + Number(minSecMatch[2]) / 60).toFixed(2)
    );
  }

  const minMatch = text.match(/(\d+)\s*(?:min\b(?!\s*\/?\s*km)|minuti\b|['′])/i);
  if (minMatch?.[1]) {
    return Number(minMatch[1]);
  }

  if (distanceKm > 0) {
    const paceSec = parsePaceToSeconds(paceStr) ?? 360;
    return Math.round((distanceKm * paceSec) / 60);
  }
  return 0;
}

function extractPace(text: string, sessionType: PlannedSessionType): string {
  const parsed = tryExtractPace(text);
  return parsed ?? defaultPaceForType(sessionType);
}

function tryExtractPace(text: string): string | null {
  const rangeMatch = text.match(
    /(\d{1,2}[:]\d{2})\s*[-–]\s*(\d{1,2}[:]\d{2})/i
  );
  if (rangeMatch?.[1] && rangeMatch?.[2]) {
    const p1 = parsePaceToSeconds(rangeMatch[1]);
    const p2 = parsePaceToSeconds(rangeMatch[2]);
    if (p1 !== null && p2 !== null) {
      return formatSecondsToPace(Math.round((p1 + p2) / 2));
    }
  }

  // Prefer explicit mm:ss paces, or M'SS followed by /km or min/km (never 1'30" durations)
  const colonMatch = text.match(/(\d{1,2}:\d{2})/);
  if (colonMatch?.[1]) {
    const sec = parsePaceToSeconds(colonMatch[1]);
    if (sec !== null && sec >= 180) {
      return formatSecondsToPace(sec);
    }
  }

  const slashPaceMatch = text.match(/(\d{1,2}[']\d{2})\s*(?:min)?\s*\/\s*km/i);
  if (slashPaceMatch?.[1]) {
    const sec = parsePaceToSeconds(slashPaceMatch[1]);
    if (sec !== null && sec >= 180) {
      return formatSecondsToPace(sec);
    }
  }

  return null;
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

function parseItalianMonthDate(
  line: string,
  state: { year: number; lastMonth: number }
): string | null {
  const m = line.match(/\b(\d{1,2})\s+([A-Za-zàèéìòù]+)\b/i);
  if (!m?.[1] || !m?.[2]) return null;

  const day = Number(m[1]);
  if (day < 1 || day > 31) return null;

  const token = m[2].toLowerCase();
  const monthEntry = ITALIAN_MONTHS.find((entry) => entry.regex.test(token));
  if (!monthEntry) return null;

  if (state.lastMonth > 0 && monthEntry.month < state.lastMonth - 1) {
    state.year += 1;
  }
  state.lastMonth = monthEntry.month;

  return `${state.year}-${String(monthEntry.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractRacePaceSeconds(rawText: string): number {
  const rgMatch = rawText.match(
    /ritmi\s*["“]?RG["”]?\b[^\n]*?(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/i
  );
  if (rgMatch?.[1] && rgMatch?.[2]) {
    const p1 = parsePaceToSeconds(rgMatch[1]);
    const p2 = parsePaceToSeconds(rgMatch[2]);
    if (p1 !== null && p2 !== null) {
      return Math.round((p1 + p2) / 2);
    }
  }
  return 338; // ~5:38/km (sub-2h / 5:35–5:40 target)
}

function substituteRacePaceTokens(text: string, rgPaceSec: number): string {
  return text
    .replace(/\bRG\s*\+\s*(\d+)\s*["″]?\s*(?:\/?\s*km)?/gi, (_, offsetStr) =>
      formatSecondsToPace(rgPaceSec + Number(offsetStr))
    )
    .replace(/\bRG\b/g, formatSecondsToPace(rgPaceSec));
}

function splitTopLevelPlusOrSemicolon(text: string): string[] {
  const parts: string[] = [];
  let depthBracket = 0;
  let depthParen = 0;
  let current = "";

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1);

    if (depthBracket === 0 && depthParen === 0 && (ch === "+" || ch === ";")) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = "";
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}

function cleanBlockLabel(raw: string, maxLen = 115): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3)}...`;
}

function buildSingleSegmentBlock(
  segmentText: string,
  phase: WorkoutBlockPhase,
  fallbackPace: string
): WorkoutBlock {
  const pace = tryExtractPace(segmentText) ?? fallbackPace;
  const dist = extractDistanceKm(segmentText);
  const dur = dist > 0 ? 0 : extractDurationMin(segmentText, 0, pace);

  return {
    label: cleanBlockLabel(segmentText),
    phase,
    ...(dist > 0 ? { distanceKm: dist } : {}),
    ...(dur > 0 ? { durationMin: dur } : {}),
    targetPaceMinKm: pace,
  };
}

function parseRichPassoTargetBlocks(params: {
  paceLine: string;
  sessionType: PlannedSessionType;
  totalDistanceKm: number;
  fallbackPace: string;
  extraNotes: string | null;
}): WorkoutBlock[] {
  const { paceLine, sessionType, totalDistanceKm, fallbackPace, extraNotes } =
    params;
  if (sessionType === "REST") return [];

  const body = paceLine.replace(/^passo\s*target\s*:\s*/i, "").trim();
  const segments = splitTopLevelPlusOrSemicolon(body);
  const rawEntries: Array<
    | { kind: "single"; text: string }
    | { kind: "repeat"; blocks: WorkoutBlock[] }
  > = [];

  for (const seg of segments) {
    // Pattern 1: "6x [2' veloci a 5:15–5:20 + 2' recupero a 6:15]" or "3 blocchi continui da [2 km a 5:35 + 1 km a 6:05]"
    const bracketRepeat = seg.match(
      /(\d+)\s*(?:x|×|blocchi(?:\s+continui)?(?:\s+da)?)\s*\[([^\]]+)\]/i
    );
    if (bracketRepeat?.[1] && bracketRepeat?.[2]) {
      const repeat = Math.min(50, Math.max(1, Number(bracketRepeat[1])));
      const innerParts = splitTopLevelPlusOrSemicolon(bracketRepeat[2]);
      const pair: WorkoutBlock[] = [];
      innerParts.forEach((inner, idx) => {
        const isRec = idx > 0 || /\brecupero|lent[oi]/i.test(inner);
        pair.push({
          ...buildSingleSegmentBlock(
            inner,
            isRec ? "RECOVERY" : "INTERVAL",
            fallbackPace
          ),
          ...(idx === 0 ? { repeat } : {}),
        });
      });
      rawEntries.push({ kind: "repeat", blocks: pair });
      continue;
    }

    // Pattern 2: "4x 1000m a 5:20–5:25 (recupero 400m a 6:20)"
    const parenRepeat = seg.match(
      /^(\d+)\s*[x×]\s*([^\(]+?)(?:\(([^)]*recupero[^)]*)\))?$/i
    );
    if (parenRepeat?.[1] && parenRepeat?.[2]) {
      const repeat = Math.min(50, Math.max(1, Number(parenRepeat[1])));
      const workPart = parenRepeat[2].trim();
      const recPart = parenRepeat[3]?.trim() ?? "";
      const pair: WorkoutBlock[] = [
        {
          ...buildSingleSegmentBlock(workPart, "INTERVAL", fallbackPace),
          repeat,
        },
      ];
      if (recPart) {
        pair.push(buildSingleSegmentBlock(recPart, "RECOVERY", "6:20/km"));
      }
      rawEntries.push({ kind: "repeat", blocks: pair });
      continue;
    }

    rawEntries.push({ kind: "single", text: seg });
  }

  const blocks: WorkoutBlock[] = [];
  const hasRepeatOrMultiple =
    rawEntries.length >= 2 || rawEntries.some((e) => e.kind === "repeat");
  const repeatIdx = rawEntries.findIndex((e) => e.kind === "repeat");

  rawEntries.forEach((entry, idx) => {
    if (entry.kind === "repeat") {
      blocks.push(...entry.blocks);
      return;
    }

    let phase: WorkoutBlockPhase = "MAIN";
    if (repeatIdx !== -1) {
      if (idx < repeatIdx) phase = "WARMUP";
      else if (idx > repeatIdx) phase = "COOLDOWN";
    } else if (hasRepeatOrMultiple && rawEntries.length >= 3) {
      if (idx === 0 && !/primi\s+3\s+km/i.test(entry.text)) {
        phase = "WARMUP";
      } else if (
        idx === rawEntries.length - 1 &&
        !/ultimi/i.test(entry.text)
      ) {
        phase = "COOLDOWN";
      }
    }

    const block = buildSingleSegmentBlock(entry.text, phase, fallbackPace);

    // Handle remaining distance on the final phase of progressive / race plans
    if (
      !block.distanceKm &&
      !block.durationMin &&
      idx === rawEntries.length - 1 &&
      totalDistanceKm > 0
    ) {
      const usedKm = blocks.reduce((sum, b) => sum + (b.distanceKm ?? 0), 0);
      if (totalDistanceKm > usedKm + 0.5) {
        block.distanceKm = Number((totalDistanceKm - usedKm).toFixed(2));
      }
    }

    // Handle range like "dal km 4 al km 16" -> 13 km when extractDistanceKm matched "4" or "16"
    const kmRange = entry.text.match(/dal\s+km\s+(\d+)\s+al\s+km\s+(\d+)/i);
    if (kmRange?.[1] && kmRange?.[2]) {
      block.distanceKm = Number(kmRange[2]) - Number(kmRange[1]) + 1;
    }

    blocks.push(block);
  });

  if (blocks.length === 0 && totalDistanceKm > 0) {
    blocks.push({
      label:
        sessionType === "LONG_RUN"
          ? "Lungo aerobico costante"
          : "Corsa strutturata",
      phase: "MAIN",
      distanceKm: totalDistanceKm,
      targetPaceMinKm: fallbackPace,
    });
  }

  if (extraNotes && blocks.length > 0) {
    const primary =
      blocks.find((b) => b.phase === "INTERVAL" || b.phase === "MAIN") ??
      blocks[0]!;
    primary.notes =
      extraNotes.length <= 200 ? extraNotes : `${extraNotes.slice(0, 197)}...`;
  }

  return blocks.slice(0, 12);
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

function cleanSessionTitle(line: string): string {
  const stripped = line
    .replace(/^[-*•|\s#]+/, "")
    .replace(/\*\*/g, "")
    .replace(/\|/g, " · ")
    .trim();
  if (stripped.length <= 155) return stripped;
  return `${stripped.slice(0, 152)}...`;
}

interface RawSessionCard {
  header: string;
  weekNumber: number;
  date: string | null;
  dayOffset: number | null;
  lines: string[];
}

function hasItalianMonthName(text: string): boolean {
  const matches = text.match(/\b\d{1,2}\s+([A-Za-zàèéìòù]+)\b/gi);
  if (!matches) return false;
  return matches.some((chunk) => {
    const word = chunk.replace(/^\d{1,2}\s+/, "").trim().toLowerCase();
    return ITALIAN_MONTHS.some((entry) => entry.regex.test(word));
  });
}

function isDayCardHeader(line: string): boolean {
  const cleaned = line.replace(/^[-*•#\s]+/, "").replace(/\*\*/g, "");
  const hasWeekday = DAY_NAME_OFFSET.some((entry) => entry.pattern.test(cleaned));
  if (!hasWeekday) return false;
  if (/^(?:distanza|passo|sforzo|focus|note)\b/i.test(cleaned)) {
    return false;
  }
  return (
    Boolean(parseExplicitDate(cleaned)) ||
    hasItalianMonthName(cleaned) ||
    (!/\d+(?:[.,]\d+)?\s*km\b/i.test(cleaned) && /\s[–—-]\s/.test(cleaned))
  );
}

function parseMultiLineCards(
  lines: string[],
  rawText: string,
  startDate: string,
  name?: string
): ParsedTrainingPlanOutput {
  const rgPaceSec = extractRacePaceSeconds(rawText);
  const yearState = {
    year: Number(startDate.slice(0, 4)) || 2026,
    lastMonth: 0,
  };

  let currentWeek = 1;
  const cards: RawSessionCard[] = [];
  let activeCard: RawSessionCard | null = null;

  for (const line of lines) {
    if (/^macrociclo\b/i.test(line)) {
      continue;
    }

    const weekMatch = line.match(
      /^(?:#+\s*)?(?:\*\*)?(?:settimana|week)\s+(\d{1,2})\b/i
    );
    if (weekMatch?.[1] && !isDayCardHeader(line)) {
      currentWeek = Math.max(1, Number(weekMatch[1]));
      continue;
    }

    if (isDayCardHeader(line)) {
      const explicitIso = parseExplicitDate(line);
      const italianIso = explicitIso ?? parseItalianMonthDate(line, yearState);
      const dayEntry = DAY_NAME_OFFSET.find((e) => e.pattern.test(line));
      activeCard = {
        header: line,
        weekNumber: currentWeek,
        date: italianIso,
        dayOffset: dayEntry ? dayEntry.offset : null,
        lines: [],
      };
      cards.push(activeCard);
      continue;
    }

    if (activeCard) {
      activeCard.lines.push(line);
    }
  }

  const usedDates = new Set<string>();
  const sessions: ParsedPlanSessionInput[] = [];

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]!;
    let sessionDate = card.date;
    if (!sessionDate) {
      if (card.dayOffset !== null) {
        const anchor = getMondayAnchorOffset(startDate, card.dayOffset);
        sessionDate = shiftDateString(
          startDate,
          anchor + (card.weekNumber - 1) * 7
        );
      } else {
        sessionDate = shiftDateString(startDate, i);
      }
    }
    while (usedDates.has(sessionDate)) {
      sessionDate = shiftDateString(sessionDate, 1);
    }
    usedDates.add(sessionDate);

    const distanceLine =
      card.lines.find((l) => /^distanza(?:\s*\/\s*durata)?\s*:/i.test(l)) ??
      "";
    const paceLineRaw =
      card.lines.find((l) => /^passo\s*target\s*:/i.test(l)) ?? "";
    const paceLine = substituteRacePaceTokens(paceLineRaw, rgPaceSec);
    const rpeLine =
      card.lines.find((l) => /^sforzo\s*percepito\s*:/i.test(l)) ?? "";
    const focusLine =
      card.lines.find((l) => /^focus\s*tecnico/i.test(l)) ?? "";

    const combinedClassificationText = `${card.header} ${paceLine}`;
    const sessionType = classifySessionType(combinedClassificationText);

    const targetDistanceKm =
      sessionType === "REST"
        ? 0
        : extractDistanceKm(distanceLine) ||
          extractDistanceKm(paceLine) ||
          extractDistanceKm(card.header);

    const rawBlocks =
      sessionType === "REST"
        ? []
        : paceLine
          ? parseRichPassoTargetBlocks({
              paceLine,
              sessionType,
              totalDistanceKm: targetDistanceKm,
              fallbackPace: defaultPaceForType(sessionType),
              extraNotes: [
                rpeLine.replace(/^sforzo\s*percepito\s*:\s*/i, "").trim(),
                focusLine
                  .replace(/^focus\s*tecnico(?:\s*\/\s*cadenza)?\s*:\s*/i, "")
                  .trim(),
              ]
                .filter(Boolean)
                .join(" | ") || null,
            })
          : buildStructuredBlocks({
              rawLine: card.header,
              sessionType,
              distanceKm: targetDistanceKm,
              durationMin: 0,
              pace: extractPace(card.header, sessionType),
            });

    const workBlock =
      rawBlocks.find((b) => b.phase === "INTERVAL") ??
      rawBlocks.find((b) => b.phase === "MAIN") ??
      rawBlocks[0];

    const targetPaceMinKm =
      sessionType === "REST"
        ? "-"
        : workBlock?.targetPaceMinKm ??
          tryExtractPace(paceLine) ??
          defaultPaceForType(sessionType);

    const targetDurationMin =
      sessionType === "REST"
        ? 0
        : Math.min(
            360,
            Math.max(
              1,
              extractDurationMin(distanceLine, targetDistanceKm, targetPaceMinKm)
            )
          );

    sessions.push({
      date: sessionDate,
      weekNumber: card.weekNumber,
      sessionType,
      title: cleanSessionTitle(card.header),
      targetDistanceKm: Number(targetDistanceKm.toFixed(2)),
      targetDurationMin: Math.round(targetDurationMin),
      targetPaceMinKm,
      blocks: rawBlocks,
    });
  }

  sessions.sort((a, b) => a.date.localeCompare(b.date));

  const inferredName = /stramilano/i.test(rawText)
    ? "Stramilano Half Marathon"
    : "Piano Gemini Mezza Maratona";

  return {
    name: name?.trim() || inferredName,
    goal: /stramilano/i.test(rawText)
      ? `Stramilano Half Marathon (21,097 km @ ${formatSecondsToPace(rgPaceSec)})`
      : "Mezza maratona sub-2h (~5:25/km)",
    sessions,
  };
}

/**
 * Pure deterministic parser for Gemini-generated running plans (supports both multi-line
 * Italian workout cards with textual dates and single-line/Markdown table weekly schedules).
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

  const cardHeaderCount = lines.filter(isDayCardHeader).length;
  const hasCardLabels = lines.some((l) =>
    /^(?:distanza(?:\s*\/\s*durata)?|passo\s*target)\s*:/i.test(l)
  );
  if (cardHeaderCount >= 2 || (cardHeaderCount >= 1 && hasCardLabels)) {
    return parseMultiLineCards(lines, rawText, startDate, name);
  }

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
 * Parses a pasted Gemini training plan into structured sessions & workout blocks.
 * Uses the fast deterministic multi-line/single-line parser first so long multi-month
 * schedules never time out on free LLM endpoints, reserving OpenRouter (12s timeout)
 * for unstructured prose without detectable workout lines.
 */
export async function parseGeminiTrainingPlan(
  rawText: string,
  startDate: string,
  name?: string
): Promise<ParsedTrainingPlanOutput> {
  const deterministic = parseGeminiPlanDeterministically(
    rawText,
    startDate,
    name
  );

  if (deterministic.sessions.length >= 2) {
    return deterministic;
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return deterministic;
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
  ];

  const prompt = [
    `Converti questo piano di allenamento in JSON valido con start_date=${startDate}.`,
    `Schema: {"name":"string","goal":"string|null","sessions":[{"date":"YYYY-MM-DD","weekNumber":1,"sessionType":"QUALITY_RUN|EASY_RUN|LONG_RUN|TEMPO|INTERVALS|RECOVERY|REST","title":"string","targetDistanceKm":8,"targetDurationMin":45,"targetPaceMinKm":"5:30/km","blocks":[{"label":"string","phase":"WARMUP|MAIN|INTERVAL|RECOVERY|COOLDOWN","repeat":1,"distanceKm":2,"durationMin":10,"targetPaceMinKm":"5:50/km"}]}]}.`,
    "Rispondi SOLO con JSON valido, senza testo extra.",
    rawText,
  ].join("\n\n");

  for (const model of models) {
    try {
      const response = await client.chat.completions.create(
        {
          model,
          temperature: 0.1,
          messages: [{ role: "user", content: prompt }],
        },
        { timeout: 12000 }
      );

      const raw = (response.choices[0]?.message?.content ?? "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      const first = raw.indexOf("{");
      const last = raw.lastIndexOf("}");
      const jsonText =
        first !== -1 && last > first ? raw.slice(first, last + 1) : raw;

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

  return deterministic;
}
