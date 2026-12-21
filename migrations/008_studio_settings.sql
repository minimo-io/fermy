ALTER TABLE generation_jobs ADD COLUMN featured boolean NOT NULL DEFAULT false, ADD COLUMN sensitive boolean NOT NULL DEFAULT false, ADD COLUMN download_count integer NOT NULL DEFAULT 0;
ALTER TABLE studio_assets ADD COLUMN sensitive boolean NOT NULL DEFAULT false;
CREATE TABLE studio_preferences (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  hidden_models text[] NOT NULL DEFAULT '{}',
  theme text NOT NULL DEFAULT 'system' CHECK(theme IN ('system','light','dark')),
  notifications boolean NOT NULL DEFAULT false
);
CREATE TABLE studio_reveals (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  credential text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY(account_id,credential)
);
