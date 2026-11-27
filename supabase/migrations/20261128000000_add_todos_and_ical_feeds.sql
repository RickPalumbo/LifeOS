-- Add To-Do tasks and iCalendar (.ics) subscription feeds tables
-- Server-only access via service_role; anon & authenticated privileges revoked.

CREATE TABLE IF NOT EXISTS public.todos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  category text NOT NULL DEFAULT 'PERSONALE',
  priority text NOT NULL DEFAULT 'MEDIUM',
  due_date date,
  completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_todos_due_completed
  ON public.todos (completed ASC, due_date ASC NULLS LAST, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ical_feeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  url text UNIQUE NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.todos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ical_feeds ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.todos FROM anon, authenticated;
REVOKE ALL ON TABLE public.ical_feeds FROM anon, authenticated;
