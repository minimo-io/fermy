ALTER TABLE studio_assets ADD COLUMN auto_generated boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX studio_asset_auto_output ON studio_assets(account_id,source_job_id) WHERE auto_generated;
ALTER TABLE generation_jobs ADD COLUMN progress_events jsonb NOT NULL DEFAULT '[]'::jsonb;
