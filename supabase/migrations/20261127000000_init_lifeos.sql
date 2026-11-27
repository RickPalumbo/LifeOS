-- LifeOS initial schema migration
-- Server-only access via service_role; anon & authenticated privileges revoked.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.biometrics_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date UNIQUE NOT NULL,
  sleep_total_min int NOT NULL DEFAULT 0,
  sleep_deep_min int NOT NULL DEFAULT 0,
  sleep_rem_min int NOT NULL DEFAULT 0,
  sleep_efficiency numeric(5,2) NOT NULL DEFAULT 0,
  resting_hr int NOT NULL,
  hrv_rmssd numeric(6,2),
  weight_kg numeric(5,2) NOT NULL,
  training_load_au numeric(8,2) NOT NULL DEFAULT 0,
  distance_km numeric(6,2) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.nutrition_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date UNIQUE NOT NULL,
  calories_kcal int NOT NULL DEFAULT 0,
  carbs_g numeric(6,2) NOT NULL DEFAULT 0,
  protein_g numeric(6,2) NOT NULL DEFAULT 0,
  fat_g numeric(6,2) NOT NULL DEFAULT 0,
  water_ml int NOT NULL DEFAULT 0,
  last_meal_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.daily_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date UNIQUE NOT NULL,
  state_vector jsonb NOT NULL,
  ai_plan jsonb NOT NULL,
  model_used text NOT NULL,
  approved_on_calendar boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text UNIQUE NOT NULL,
  encrypted_access_token text NOT NULL,
  encrypted_refresh_token text NOT NULL,
  expiry_date timestamptz,
  scope text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_biometrics_daily_date_desc
  ON public.biometrics_daily (date DESC);

CREATE INDEX IF NOT EXISTS idx_nutrition_logs_date_desc
  ON public.nutrition_logs (date DESC);

CREATE INDEX IF NOT EXISTS idx_daily_plans_date_desc
  ON public.daily_plans (date DESC);

ALTER TABLE public.biometrics_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nutrition_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.biometrics_daily FROM anon, authenticated;
REVOKE ALL ON TABLE public.nutrition_logs FROM anon, authenticated;
REVOKE ALL ON TABLE public.daily_plans FROM anon, authenticated;
REVOKE ALL ON TABLE public.user_tokens FROM anon, authenticated;
