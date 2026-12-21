ALTER TABLE generation_jobs ADD COLUMN cancel_requested_at timestamptz, ADD COLUMN progress jsonb;
