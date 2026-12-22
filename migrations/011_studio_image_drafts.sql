CREATE TABLE studio_image_drafts (account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, draft jsonb NOT NULL);
