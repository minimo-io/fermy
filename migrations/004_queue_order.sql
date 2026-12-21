ALTER TABLE generation_jobs ADD COLUMN queue_at timestamptz;
UPDATE generation_jobs SET queue_at=created_at;
ALTER TABLE generation_jobs ALTER COLUMN queue_at SET DEFAULT now(), ALTER COLUMN queue_at SET NOT NULL;
CREATE INDEX generation_queue_order ON generation_jobs(queue_at,id) WHERE status='queued';
