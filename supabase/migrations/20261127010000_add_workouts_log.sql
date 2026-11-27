-- Add individual workout logging table for full training history and manual entries
-- Server-only access via service_role; anon & authenticated privileges revoked.

CREATE TABLE IF NOT EXISTS public.workouts_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  type text NOT NULL,
  duration_min numeric(6,2) NOT NULL,
  distance_km numeric(6,2) NOT NULL DEFAULT 0,
  avg_hr int NOT NULL DEFAULT 0,
  perceived_exertion numeric(4,2) NOT NULL DEFAULT 0,
  training_load_au numeric(8,2) NOT NULL DEFAULT 0,
  performed_at timestamptz NOT NULL,
  notes text,
  source text NOT NULL DEFAULT 'health_connect',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workouts_log_date_desc
  ON public.workouts_log (date DESC, performed_at DESC);

ALTER TABLE public.workouts_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.workouts_log FROM anon, authenticated;
