# LifeOS — Technical Specification (`SPEC.md`)

## 1. Overview & Training Goal
**LifeOS** is a personal Progressive Web App (PWA) built with Next.js 15 (App Router), TypeScript (`strict: true`), Tailwind CSS v4, Supabase, Google Calendar API, Open-Meteo API, and **Perplexity: Decider V1.3 (free)** via OpenRouter.

It unifies daily biometrics (Android Health Connect), nutrition logs (Cronometer / Health Connect), local weather (Milano — Città Studi), and Google Calendar commitments to automatically decide **whether, when, and how intensely to run** (optimizing toward a **sub-2h half marathon**, target pace **~5:25 min/km**), dynamically adapt nutritional targets, and schedule blocks directly onto Google Calendar.

---

## 2. Domain Rules & Decision Engine Pipeline

### 2.1 Stage 1 — Deterministic Scoring (`src/lib/decision-engine/scoring.ts`)
100% deterministic, zero LLM calls.

#### Readiness Score (`0–100`)
- Trailing 14-day averages (computed from up to 14 prior days, falling back to today's metric if no prior history exists):
  - $\mu_{\text{sleep}}$ = mean `sleep_total_min`
  - $\mu_{\text{rhr}}$ = mean `resting_hr`
- **Sleep Component** (max 50 pt):
  $$\text{sleepComponent} = \text{clamp}\left(\frac{\text{todaySleep}}{\mu_{\text{sleep}}} \times 45,\ 0,\ 50\right)$$
- **Resting Heart Rate Component** (max 50 pt):
  - If $\text{todayRhr} \le \mu_{\text{rhr}}$:
    $$\text{rhrComponent} = 45 + \min\left(5,\ (\mu_{\text{rhr}} - \text{todayRhr}) \times 2.5\right)$$
  - If $\text{todayRhr} > \mu_{\text{rhr}}$:
    $$\text{rhrComponent} = \max\left(0,\ 45 - (\text{todayRhr} - \mu_{\text{rhr}}) \times 6\right)$$
- **Acute Fatigue Penalty**:
  - Subtract `15` points if yesterday's `distance_km > 12` OR yesterday's `training_load_au > 600`.
- **Final Score**:
  $$\text{readinessScore} = \text{round}(\text{clamp}(\text{sleepComponent} + \text{rhrComponent} - \text{fatiguePenalty},\ 0,\ 100))$$

#### Acute:Chronic Workload Ratio (`ACWR`)
- `acuteLoad7d` = sum of `training_load_au` across the trailing 7 days (inclusive of today).
- `chronicLoad28d` = (sum of `training_load_au` across the trailing 28 days) / 4.
- `acwr = chronicLoad28d > 0 ? Number((acuteLoad7d / chronicLoad28d).toFixed(2)) : 1.0`.

#### Hard Intensity Guardrails (`maxAllowedIntensity`)
- If `acwr > 1.35` OR `readinessScore < 50`: **`"REST_OR_RECOVERY"`**
- Else if `readinessScore >= 75` AND `acwr >= 0.8` AND `acwr <= 1.2`: **`"QUALITY_RUN"`**
- Otherwise (`readinessScore` 50–74, or `acwr` between `1.21` and `1.35`, or `acwr < 0.8`): **`"EASY_RUN"`**

> Note: Even if `acwr <= 1.25` was considered, `acwr > 1.2` forces `"EASY_RUN"`, so `"QUALITY_RUN"` requires `readinessScore >= 75` and `0.8 <= acwr <= 1.2`.

#### Nutritional Balance & Digestive Lock
- Planned reference run distance:
  - `QUALITY_RUN`: `12 km` (e.g., threshold / half-marathon pace intervals @ ~5:05–5:25/km)
  - `EASY_RUN`: `8 km` (aerobic base @ ~5:35–5:55/km)
  - `REST_OR_RECOVERY`: `0 km`
- `baseKcal = round(weightKg * 31)`
- `estimatedRunKcal = round(weightKg * plannedDistanceKm * 1.03)`
- `targetCaloriesKcal = baseKcal + estimatedRunKcal`
- `targetProteinG = round(weightKg * 1.8)`
- `targetFatG = round(weightKg * 0.8)`
- `targetCarbsG = max(0, round((targetCaloriesKcal - targetProteinG * 4 - targetFatG * 9) / 4))`
- Remaining macros = `max(0, target - consumedToday)` for calories, carbs, protein, and fat.
- `digestiveLockUntil`: if `last_meal_at` is present, add **90 minutes** (`last_meal_at + 90m`); otherwise `null`.

### 2.2 Stage 2 — Slot Finder & Open-Meteo (`src/lib/decision-engine/slotFinder.ts`, `weather.ts`)
- Fetches today's events on primary Google Calendar in `Europe/Rome` (gracefully degrades to empty event list if Calendar is not yet connected).
- Scans `07:00` to `21:30` (`Europe/Rome`) for free intervals of at least **75 minutes** (45–50 min run + 25 min shower/change), respecting `digestiveLockUntil` (and current time if running during the same day).
- Avoids primary meal windows (`12:30–13:30` and `20:00–21:00`) unless no non-meal alternatives exist.
- Queries Open-Meteo hourly forecast (`temperature_2m`, `precipitation_probability`, `weathercode`) for `DEFAULT_LATITUDE=45.4781`, `DEFAULT_LONGITUDE=9.2277`.
- Annotates each slot with temperature (`°C`), rain probability (`%`), weather label, daylight status, and preference score (penalizing rain > 60% and dark hours when daylight alternatives exist).

### 2.3 Stage 3 — Hybrid Decision Synthesizer (`src/lib/decision-engine/synthesizer.ts`)
- Calls OpenRouter via official `openai` SDK with `model: process.env.DECISION_MODEL || "perplexity/decider-v1.3:free"` and `temperature: 0.1`.
- System prompt provides the full `DecisionStateVector` and exact `DailyPlanOutput` JSON schema, forbidding exceeding `maxAllowedIntensity` or picking times outside `candidateSlots`.
- **Anti-Crash Parsing, Retry & Fallback Pipeline**:
  1. Strip `<think>[\s\S]*?<\/think>` blocks and markdown ```` ```json ... ``` ```` fences.
  2. Parse JSON and validate with `DailyPlanOutputSchema.safeParse()`.
  3. On parse or Zod failure, perform **1 automatic retry** passing the exact Zod error message and requesting corrected JSON only.
  4. Enforce deterministic guardrails (`enforceDecisionGuardrails`) so `maxAllowedIntensity` and `candidateSlots` constraints can never be violated.
  5. If the retry fails, `OPENROUTER_API_KEY` is missing, or OpenRouter returns HTTP `429` / network error, execute `buildDeterministicFallbackPlan(stateVector)` to guarantee zero downtime.

---

## 3. Supabase Schema (`supabase/migrations/20261127000000_init_lifeos.sql`)
- `biometrics_daily`: `id uuid PK`, `date date UNIQUE NOT NULL`, `sleep_total_min int`, `sleep_deep_min int`, `sleep_rem_min int`, `sleep_efficiency numeric`, `resting_hr int`, `hrv_rmssd numeric`, `weight_kg numeric`, `training_load_au numeric`, `distance_km numeric`, `updated_at timestamptz`.
- `nutrition_logs`: `id uuid PK`, `date date UNIQUE NOT NULL`, `calories_kcal int`, `carbs_g numeric`, `protein_g numeric`, `fat_g numeric`, `water_ml int`, `last_meal_at timestamptz`, `updated_at timestamptz`.
- `daily_plans`: `id uuid PK`, `date date UNIQUE NOT NULL`, `state_vector jsonb NOT NULL`, `ai_plan jsonb NOT NULL`, `model_used text NOT NULL`, `approved_on_calendar boolean DEFAULT false`, `created_at timestamptz`.
- `user_tokens`: `id uuid PK`, `provider text UNIQUE NOT NULL`, `encrypted_access_token text NOT NULL`, `encrypted_refresh_token text NOT NULL`, `expiry_date timestamptz`, `scope text`, `updated_at timestamptz`.
- All tables enforce Row Level Security (`ENABLE ROW LEVEL SECURITY`) with `anon` and `authenticated` privileges revoked; all server access uses `SUPABASE_SERVICE_ROLE_KEY`.

---

## 4. API Endpoints
- `POST /api/sync/health`: Bearer-authenticated ingestion (`HEALTH_SYNC_API_KEY`), Zod-validated `HealthSyncPayloadSchema`, idempotent upsert into `biometrics_daily` & `nutrition_logs`.
- `GET /api/decision/today`: Returns today's latest saved plan, biometrics readiness availability, live Google Calendar connection & events, and active model info.
- `POST /api/decision/generate`: Orchestrates `scoring -> slotFinder -> synthesizer`, persists to `daily_plans`, returns `{ stateVector, plan, source, modelUsed, approvedOnCalendar, date }`.
- `GET /api/auth/google`, `GET /api/auth/google/callback`, `POST /api/auth/google/disconnect`: Google Calendar OAuth2 flow with CSRF `state` and AES-256-GCM encrypted token storage.
- `POST /api/calendar/approve`: Persists approved `[LifeOS]` events to Google Calendar (`colorId: "10"` for `RUN`, `"5"` for `MEAL`, `"7"` for `RECOVERY`, 15-min popup reminder) and marks `daily_plans.approved_on_calendar = true`.

---

## 5. Environment Variables
See `.env.example` for the complete list:
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `HEALTH_SYNC_API_KEY`
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `OAUTH_COOKIE_SECRET`
- `OPENROUTER_API_KEY`, `DECISION_MODEL`, `OPENROUTER_BASE_URL`
- `NEXT_PUBLIC_APP_URL`, `DEFAULT_LATITUDE`, `DEFAULT_LONGITUDE`, `USER_TIMEZONE`

---

## 6. Worker Branch Ownership (Phase 1)
- `feat/db-and-sync`: Supabase migration, `src/lib/health/load.ts`, `src/app/api/sync/health/route.ts`, `scripts/seed-mock-health.ts`
- `feat/decision-engine`: `src/lib/decision-engine/{scoring,weather,slotFinder,synthesizer}.ts`, `src/app/api/decision/{generate,today}/route.ts`, `tests/decision-engine.test.ts`
- `feat/google-calendar`: `src/lib/crypto.ts`, `src/lib/google-calendar.ts`, `src/app/api/auth/google/**/route.ts`, `src/app/api/calendar/approve/route.ts`
- `feat/dashboard-ui`: `public/manifest.json`, `public/icons/icon.svg`, `src/app/{icon,apple-icon,layout,page}.tsx`, `src/app/globals.css`, `src/components/*.tsx`
