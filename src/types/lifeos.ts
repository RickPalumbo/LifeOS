export interface WorkoutEntry {
  type: string;
  durationMin: number;
  distanceKm: number;
  avgHr: number;
  perceivedExertion: number;
  timestamp: string;
}

export interface HealthSyncPayload {
  date: string;
  sleep: {
    totalMinutes: number;
    deepMinutes: number;
    remMinutes: number;
    efficiencyScore: number;
  };
  heart: {
    restingHr: number;
    hrvRmssd: number | null;
  };
  workouts: WorkoutEntry[];
  nutrition: {
    caloriesKcal: number;
    carbsG: number;
    proteinG: number;
    fatG: number;
    waterMl: number;
    lastMealTimestamp: string | null;
  };
  body: {
    weightKg: number;
  };
}

export type MaxAllowedIntensity =
  | "QUALITY_RUN"
  | "EASY_RUN"
  | "REST_OR_RECOVERY";

export interface ReadinessBreakdown {
  sleepComponent: number;
  rhrComponent: number;
  fatiguePenalty: number;
  avgSleep14dMin: number;
  avgRhr14dBpm: number;
  todaySleepMin: number;
  todayRhrBpm: number;
  yesterdayDistanceKm: number;
  yesterdayTrainingLoadAu: number;
}

export interface NutritionBalance {
  weightKg: number;
  baseKcal: number;
  estimatedRunKcal: number;
  targetCaloriesKcal: number;
  targetCarbsG: number;
  targetProteinG: number;
  targetFatG: number;
  consumedCaloriesKcal: number;
  consumedCarbsG: number;
  consumedProteinG: number;
  consumedFatG: number;
  remainingCaloriesKcal: number;
  remainingCarbsG: number;
  remainingProteinG: number;
  remainingFatG: number;
  waterMl: number;
}

export interface CandidateSlot {
  startIso: string;
  endIso: string;
  durationMin: number;
  temperatureC: number;
  precipitationProbability: number;
  weatherCode: number;
  weatherLabel: string;
  isDaylight: boolean;
  overlapsMealWindow: boolean;
  score: number;
}

export interface WeatherHourlyPoint {
  timeIso: string;
  temperatureC: number;
  precipitationProbability: number;
  weatherCode: number;
  weatherLabel: string;
}

export interface WeatherSummary {
  locationName: string;
  latitude: number;
  longitude: number;
  currentTempC: number;
  minTempC: number;
  maxTempC: number;
  maxRainProbability: number;
  summaryLabel: string;
  hourly: WeatherHourlyPoint[];
}

export interface CalendarEventSummary {
  id: string;
  summary: string;
  startIso: string;
  endIso: string;
  location?: string;
  isLifeOS: boolean;
  calendarName?: string;
  source?: "google" | "ical";
}

export type TodoCategory = "STUDIO" | "CORSA" | "SALUTE" | "PERSONALE";

export type TodoPriority = "HIGH" | "MEDIUM" | "LOW";

export interface TodoRow {
  id: string;
  title: string;
  category: TodoCategory;
  priority: TodoPriority;
  due_date: string | null;
  completed: boolean;
  completed_at: string | null;
  created_at: string;
}

export interface IcalFeedRow {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  created_at: string;
}

export interface GoogleTaskItem {
  id: string;
  taskListId: string;
  taskListTitle: string;
  title: string;
  notes: string | null;
  dueDate: string | null;
  completed: boolean;
}

export interface GoogleTasksResult {
  connected: boolean;
  enabled: boolean;
  tasks: GoogleTaskItem[];
  errorHint?: string;
}

export interface GoogleHealthSyncResult {
  ok: boolean;
  syncedDays: number;
  syncedWorkouts: number;
  daysRequested?: number;
  dateRange?: {
    from: string;
    to: string;
  };
  warnings: string[];
}

export type WorkoutBlockPhase =
  | "WARMUP"
  | "MAIN"
  | "INTERVAL"
  | "RECOVERY"
  | "COOLDOWN";

export interface WorkoutBlock {
  label: string;
  phase: WorkoutBlockPhase;
  repeat?: number;
  distanceKm?: number;
  durationMin?: number;
  targetPaceMinKm?: string;
  notes?: string;
}

export type PlannedSessionType =
  | "QUALITY_RUN"
  | "EASY_RUN"
  | "LONG_RUN"
  | "TEMPO"
  | "INTERVALS"
  | "RECOVERY"
  | "REST";

export type PlanSessionStatus =
  | "PLANNED"
  | "COMPLETED"
  | "PARTIAL"
  | "ADAPTED"
  | "SKIPPED";

export interface TrainingPlanRow {
  id: string;
  name: string;
  goal: string | null;
  raw_source: string;
  start_date: string;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface TrainingPlanSessionRow {
  id: string;
  plan_id: string;
  date: string;
  week_number: number;
  session_type: PlannedSessionType;
  title: string;
  target_distance_km: number;
  target_duration_min: number;
  target_pace_min_km: string;
  blocks: WorkoutBlock[];
  status: PlanSessionStatus;
  matched_workout_id: string | null;
  actual_distance_km: number | null;
  actual_pace_min_km: string | null;
  pace_delta_sec_per_km: number | null;
  adaptation_note: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AdaptedSessionSummary {
  originalTitle: string;
  adaptedTitle: string;
  sessionType: PlannedSessionType;
  targetDistanceKm: number;
  targetDurationMin: number;
  targetPaceMinKm: string;
  blocks: WorkoutBlock[];
  wasAdapted: boolean;
  adaptationReason: string;
  recentAvgPaceDeltaSecPerKm: number | null;
}

export interface WatchHrZone {
  zone: 1 | 2 | 3 | 4 | 5;
  label: string;
  minBpm: number;
  maxBpm: number;
}

export interface HealthConnectPlannedStep {
  phase: WorkoutBlockPhase;
  title: string;
  completionGoal: {
    type: "DISTANCE_METERS" | "DURATION_SECONDS";
    value: number;
  };
  speedTargetMps: {
    min: number;
    max: number;
  } | null;
  paceRangeMinKm: string | null;
  hrZone: WatchHrZone;
}

export interface HealthConnectPlannedBlock {
  title: string;
  repetitions: number;
  steps: HealthConnectPlannedStep[];
}

export interface WatchStructuredWorkout {
  sessionId: string;
  date: string;
  title: string;
  sessionType: PlannedSessionType;
  watchModeLabel: string;
  isAdapted: boolean;
  adaptationReason: string | null;
  targetDistanceKm: number;
  targetDurationMin: number;
  targetPaceMinKm: string;
  primaryHrZone: WatchHrZone;
  watchSettings: {
    autoLapKm: number;
    paceAlertBandSec: number;
    includeWarmupCooldown: boolean;
  };
  blocks: HealthConnectPlannedBlock[];
  healthConnectRecord: {
    recordType: "PlannedExerciseSessionRecord";
    exerciseType: "RUNNING";
    title: string;
    notes: string;
    startDate: string;
    blocks: HealthConnectPlannedBlock[];
  };
}

export interface DecisionStateVector {
  date: string;
  readinessScore: number;
  readinessBreakdown: ReadinessBreakdown;
  maxAllowedIntensity: MaxAllowedIntensity;
  acwr: number;
  acuteLoad7d: number;
  chronicLoad28d: number;
  nutritionBalance: NutritionBalance;
  digestiveLockUntil: string | null;
  candidateSlots: CandidateSlot[];
  weatherSummary: WeatherSummary;
  plannedSession?: TrainingPlanSessionRow | null;
  adaptedSession?: AdaptedSessionSummary | null;
  recentPaceDeltaSecPerKm?: number | null;
}

export type VerdictColor = "GREEN" | "YELLOW" | "RED";

export type RunAction =
  | "QUALITY_RUN"
  | "EASY_RUN"
  | "ACTIVE_RECOVERY"
  | "REST";

export type ProposedEventCategory = "RUN" | "MEAL" | "RECOVERY";

export interface ProposedCalendarEvent {
  title: string;
  description: string;
  startIso: string;
  endIso: string;
  category: ProposedEventCategory;
}

export interface RunDecision {
  action: RunAction;
  title: string;
  targetDistanceKm: number;
  targetDurationMin: number;
  targetPaceMinKm: string;
  recommendedSlot: {
    startIso: string;
    endIso: string;
  } | null;
  rationale: string;
}

export interface NutritionPlan {
  adjustedCaloriesKcal: number;
  remainingCarbsG: number;
  remainingProteinG: number;
  remainingFatG: number;
  preRunFueling: string;
  nextMealAdvice: string;
}

export interface DailyPlanOutput {
  verdictColor: VerdictColor;
  runDecision: RunDecision;
  nutritionPlan: NutritionPlan;
  proposedCalendarEvents: ProposedCalendarEvent[];
}

export interface BiometricsDailyRow {
  id?: string;
  date: string;
  sleep_total_min: number;
  sleep_deep_min: number;
  sleep_rem_min: number;
  sleep_efficiency: number;
  resting_hr: number;
  hrv_rmssd: number | null;
  weight_kg: number;
  training_load_au: number;
  distance_km: number;
  updated_at?: string;
}

export interface NutritionLogRow {
  id?: string;
  date: string;
  calories_kcal: number;
  carbs_g: number;
  protein_g: number;
  fat_g: number;
  water_ml: number;
  last_meal_at: string | null;
  updated_at?: string;
}

export interface DailyPlanRow {
  id?: string;
  date: string;
  state_vector: DecisionStateVector;
  ai_plan: DailyPlanOutput;
  model_used: string;
  approved_on_calendar: boolean;
  created_at?: string;
}

export interface UserTokenRow {
  id?: string;
  provider: string;
  encrypted_access_token: string;
  encrypted_refresh_token: string;
  expiry_date: string | null;
  scope: string | null;
  updated_at?: string;
}

export type WorkoutSource = "health_connect" | "manual";

export interface WorkoutLogRow {
  id?: string;
  date: string;
  type: string;
  duration_min: number;
  distance_km: number;
  avg_hr: number;
  perceived_exertion: number;
  training_load_au: number;
  performed_at: string;
  notes: string | null;
  source: WorkoutSource;
  created_at?: string;
}

export type DecisionSource =
  | "perplexity-decider-v1.3"
  | "deterministic-fallback";

export interface DecisionGenerateResponse {
  date: string;
  stateVector: DecisionStateVector;
  plan: DailyPlanOutput;
  source: DecisionSource;
  modelUsed: string;
  approvedOnCalendar: boolean;
}

export interface CalendarEventsResult {
  connected: boolean;
  events: CalendarEventSummary[];
}

export interface CalendarApproveResponse {
  ok: boolean;
  insertedCount: number;
  insertedIds: string[];
  approvedOnCalendar: boolean;
}

export interface DashboardDataResponse {
  date: string;
  hasBiometrics: boolean;
  hasNutrition: boolean;
  calendarConnected: boolean;
  existingCalendarEvents: CalendarEventSummary[];
  todayBiometrics: BiometricsDailyRow | null;
  todayNutrition: NutritionLogRow | null;
  biometricsHistory: BiometricsDailyRow[];
  nutritionHistory: NutritionLogRow[];
  workoutsHistory: WorkoutLogRow[];
  todos: TodoRow[];
  icalFeeds: IcalFeedRow[];
  googleTasksConnected: boolean;
  googleTasksErrorHint: string | null;
  googleTasks: GoogleTaskItem[];
  googleHealthConnected: boolean;
  activeTrainingPlan: TrainingPlanRow | null;
  trainingPlanSessions: TrainingPlanSessionRow[];
  planRecord: {
    stateVector: DecisionStateVector;
    plan: DailyPlanOutput;
    modelUsed: string;
    source: DecisionSource;
    approvedOnCalendar: boolean;
    createdAt: string | null;
  } | null;
  activeModel: string;
}
