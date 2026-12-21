ALTER TABLE accounts ADD COLUMN role text NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin'));
ALTER TABLE generation_jobs ADD COLUMN request_id uuid;
ALTER TABLE generation_jobs ADD COLUMN compute_ms bigint;
ALTER TABLE generation_jobs ADD COLUMN idempotency_key text;
ALTER TABLE generation_jobs ADD COLUMN input_hash text;
CREATE UNIQUE INDEX generation_idempotency ON generation_jobs(account_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE api_requests (
  id uuid PRIMARY KEY,
  method text NOT NULL,
  endpoint text NOT NULL,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  key_id uuid REFERENCES api_keys(id) ON DELETE SET NULL,
  auth_kind text CHECK(auth_kind IN ('api_key','session','anonymous')),
  status integer,
  elapsed_ms integer,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX api_requests_reports ON api_requests(started_at, endpoint);
CREATE INDEX api_requests_owner ON api_requests(account_id,started_at);
CREATE TABLE inference_usage (
  job_id uuid PRIMARY KEY REFERENCES generation_jobs(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  modality text NOT NULL,
  model text NOT NULL,
  outcome text NOT NULL,
  elapsed_ms bigint NOT NULL CHECK(elapsed_ms>=0),
  output_count int NOT NULL CHECK(output_count>=0),
  pixel_steps bigint NOT NULL CHECK(pixel_steps>=0),
  price_version text NOT NULL DEFAULT 'free-v1',
  charge_micros bigint NOT NULL DEFAULT 0 CHECK(charge_micros>=0),
  currency char(3) NOT NULL DEFAULT 'USD',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inference_usage_report ON inference_usage(created_at,model);
