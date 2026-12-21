ALTER TABLE generation_jobs DROP CONSTRAINT generation_jobs_status_check;
ALTER TABLE generation_jobs ADD CONSTRAINT generation_jobs_status_check CHECK (status IN ('queued','running','succeeded','failed','cancelled'));
ALTER TABLE generation_jobs ADD COLUMN favorite boolean NOT NULL DEFAULT false,
  ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN collection text NOT NULL DEFAULT '',
  ADD COLUMN dismissed_at timestamptz,
  ADD COLUMN deleted_at timestamptz;
CREATE TABLE studio_prompts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title text NOT NULL,
  prompt text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX studio_prompts_owner ON studio_prompts(account_id,created_at DESC);
