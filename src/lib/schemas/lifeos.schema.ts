import { z } from "zod";

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const isoOffsetRegex =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export const IsoDateTimeSchema = z
  .string()
  .regex(isoOffsetRegex, "Expected ISO-8601 datetime with timezone offset");

export const WorkoutEntrySchema = z.object({
  type: z.string().min(1).max(64),
  durationMin: z.number().min(0).max(1440),
  distanceKm: z.number().min(0).max(300),
  avgHr: z.number().min(30).max(240),
  perceivedExertion: z.number().min(0).max(10),
  timestamp: IsoDateTimeSchema,
});

export const HealthSyncPayloadSchema = z.object({
  date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD"),
  sleep: z.object({
    totalMinutes: z.number().int().min(0).max(1440),
    deepMinutes: z.number().int().min(0).max(1440),
    remMinutes: z.number().int().min(0).max(1440),
    efficiencyScore: z.number().min(0).max(100),
  }),
  heart: z.object({
    restingHr: z.number().int().min(25).max(200),
    hrvRmssd: z.number().min(0).max(300).nullable(),
  }),
  workouts: z.array(WorkoutEntrySchema),
  nutrition: z.object({
    caloriesKcal: z.number().int().min(0).max(15000),
    carbsG: z.number().min(0).max(2000),
    proteinG: z.number().min(0).max(1000),
    fatG: z.number().min(0).max(1000),
    waterMl: z.number().int().min(0).max(20000),
    lastMealTimestamp: IsoDateTimeSchema.nullable(),
  }),
  body: z.object({
    weightKg: z.number().min(30).max(250),
  }),
});

export const ProposedCalendarEventSchema = z.object({
  title: z.string().min(1).max(140),
  description: z.string().min(1).max(1000),
  startIso: IsoDateTimeSchema,
  endIso: IsoDateTimeSchema,
  category: z.enum(["RUN", "MEAL", "RECOVERY"]),
});

export const RunDecisionSchema = z.object({
  action: z.enum(["QUALITY_RUN", "EASY_RUN", "ACTIVE_RECOVERY", "REST"]),
  title: z.string().min(1).max(140),
  targetDistanceKm: z.number().min(0).max(60),
  targetDurationMin: z.number().int().min(0).max(360),
  targetPaceMinKm: z.string().min(1).max(32),
  recommendedSlot: z
    .object({
      startIso: IsoDateTimeSchema,
      endIso: IsoDateTimeSchema,
    })
    .nullable(),
  rationale: z.string().min(1).max(1200),
});

export const NutritionPlanSchema = z.object({
  adjustedCaloriesKcal: z.number().int().min(0).max(10000),
  remainingCarbsG: z.number().min(0).max(1500),
  remainingProteinG: z.number().min(0).max(500),
  remainingFatG: z.number().min(0).max(500),
  preRunFueling: z.string().min(1).max(500),
  nextMealAdvice: z.string().min(1).max(500),
});

export const DailyPlanOutputSchema = z.object({
  verdictColor: z.enum(["GREEN", "YELLOW", "RED"]),
  runDecision: RunDecisionSchema,
  nutritionPlan: NutritionPlanSchema,
  proposedCalendarEvents: z.array(ProposedCalendarEventSchema).max(6),
});

export const DecisionGenerateRequestSchema = z
  .object({
    date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").optional(),
  })
  .optional();

export const CalendarApproveRequestSchema = z
  .object({
    date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").optional(),
    events: z.array(ProposedCalendarEventSchema).max(6).optional(),
  })
  .optional();

export const ManualWorkoutInputSchema = z.object({
  date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").optional(),
  type: z.enum(["RUNNING", "STRENGTH", "CYCLING", "MOBILITY", "WALKING"]),
  durationMin: z.number().min(1).max(600),
  distanceKm: z.number().min(0).max(200),
  avgHr: z.number().int().min(0).max(240),
  perceivedExertion: z.number().min(0).max(10),
  performedAt: IsoDateTimeSchema.optional(),
  notes: z.string().max(240).optional(),
});

export const ManualNutritionLogInputSchema = z.object({
  date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").optional(),
  mode: z.enum(["add", "set"]),
  caloriesKcal: z.number().int().min(0).max(15000),
  carbsG: z.number().min(0).max(2000),
  proteinG: z.number().min(0).max(1000),
  fatG: z.number().min(0).max(1000),
  waterMl: z.number().int().min(0).max(20000),
  updateLastMeal: z.boolean().optional(),
});

export const ManualBiometricsInputSchema = z.object({
  date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").optional(),
  sleepTotalMin: z.number().int().min(0).max(1440),
  sleepDeepMin: z.number().int().min(0).max(1440),
  sleepRemMin: z.number().int().min(0).max(1440),
  sleepEfficiency: z.number().min(0).max(100),
  restingHr: z.number().int().min(25).max(200),
  hrvRmssd: z.number().min(0).max(300).nullable(),
  weightKg: z.number().min(30).max(250),
});

export const TodoCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  category: z.enum(["STUDIO", "CORSA", "SALUTE", "PERSONALE"]).default("PERSONALE"),
  priority: z.enum(["HIGH", "MEDIUM", "LOW"]).default("MEDIUM"),
  dueDate: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").nullable().optional(),
});

export const TodoUpdateSchema = z
  .object({
    completed: z.boolean().optional(),
    title: z.string().trim().min(1).max(160).optional(),
    category: z.enum(["STUDIO", "CORSA", "SALUTE", "PERSONALE"]).optional(),
    priority: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
    dueDate: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").nullable().optional(),
  })
  .refine(
    (obj) =>
      obj.completed !== undefined ||
      obj.title !== undefined ||
      obj.category !== undefined ||
      obj.priority !== undefined ||
      obj.dueDate !== undefined,
    { message: "At least one field must be provided." }
  );

export const IcalFeedCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().min(8).max(1000),
});

export const GoogleTaskCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  dueDate: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").nullable().optional(),
  notes: z.string().trim().max(500).optional(),
  taskListId: z.string().trim().min(1).max(120).optional(),
});

export const GoogleTaskUpdateSchema = z.object({
  taskListId: z.string().trim().min(1).max(120),
  completed: z.boolean(),
});

export const WorkoutBlockSchema = z.object({
  label: z.string().trim().min(1).max(120),
  phase: z.enum(["WARMUP", "MAIN", "INTERVAL", "RECOVERY", "COOLDOWN"]),
  repeat: z.number().int().min(1).max(50).optional(),
  distanceKm: z.number().min(0).max(60).optional(),
  durationMin: z.number().min(0).max(360).optional(),
  targetPaceMinKm: z.string().trim().min(1).max(32).optional(),
  notes: z.string().trim().max(200).optional(),
});

export const ParsedPlanSessionSchema = z.object({
  date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD"),
  weekNumber: z.number().int().min(1).max(52),
  sessionType: z.enum([
    "QUALITY_RUN",
    "EASY_RUN",
    "LONG_RUN",
    "TEMPO",
    "INTERVALS",
    "RECOVERY",
    "REST",
  ]),
  title: z.string().trim().min(1).max(160),
  targetDistanceKm: z.number().min(0).max(60),
  targetDurationMin: z.number().int().min(0).max(360),
  targetPaceMinKm: z.string().trim().min(1).max(32),
  blocks: z.array(WorkoutBlockSchema).max(12),
});

export const ParsedTrainingPlanSchema = z.object({
  name: z.string().trim().min(1).max(120),
  goal: z.string().trim().max(200).nullable(),
  sessions: z.array(ParsedPlanSessionSchema).min(1).max(120),
});

export const TrainingPlanImportRequestSchema = z.object({
  name: z.string().trim().max(120).optional(),
  goal: z.string().trim().max(200).optional(),
  startDate: z.string().regex(dateRegex, "Date must be YYYY-MM-DD").optional(),
  rawText: z.string().trim().min(10).max(30000),
});
