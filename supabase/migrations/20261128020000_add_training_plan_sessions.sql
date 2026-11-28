CREATE TABLE IF NOT EXISTS public.training_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  goal text,
  raw_source text NOT NULL,
  start_date date NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.training_plan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.training_plans(id) ON DELETE CASCADE,
  date date NOT NULL,
  week_number integer NOT NULL DEFAULT 1,
  session_type text NOT NULL,
  title text NOT NULL,
  target_distance_km numeric(5,2) NOT NULL DEFAULT 0,
  target_duration_min integer NOT NULL DEFAULT 0,
  target_pace_min_km text NOT NULL DEFAULT '-',
  blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'PLANNED',
  matched_workout_id uuid REFERENCES public.workouts_log(id) ON DELETE SET NULL,
  actual_distance_km numeric(5,2),
  actual_pace_min_km text,
  pace_delta_sec_per_km integer,
  adaptation_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS training_plans_active_idx
  ON public.training_plans (active, created_at DESC);

CREATE INDEX IF NOT EXISTS training_plan_sessions_plan_date_idx
  ON public.training_plan_sessions (plan_id, date ASC);

ALTER TABLE public.training_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_plan_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.training_plans FROM anon, authenticated;
REVOKE ALL ON TABLE public.training_plan_sessions FROM anon, authenticated;
