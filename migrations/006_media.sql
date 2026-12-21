CREATE TABLE studio_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  mime text NOT NULL,
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  source_job_id uuid REFERENCES generation_jobs(id)
);
CREATE INDEX studio_assets_owner ON studio_assets(account_id,created_at DESC);
ALTER TABLE inference_usage ADD COLUMN video_ms bigint NOT NULL DEFAULT 0 CHECK(video_ms>=0);
