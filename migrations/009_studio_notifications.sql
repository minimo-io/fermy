ALTER TABLE studio_preferences ADD COLUMN telegram_notifications boolean NOT NULL DEFAULT false,
  ADD COLUMN email_notifications boolean NOT NULL DEFAULT false;
CREATE TABLE studio_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  job_id uuid REFERENCES generation_jobs(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK(channel IN ('telegram','email')),
  kind text NOT NULL CHECK(kind IN ('test','generation')),
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  UNIQUE(job_id,channel)
);
CREATE INDEX studio_notifications_queue ON studio_notifications(status,created_at);
CREATE FUNCTION studio_queue_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('succeeded','failed','cancelled') AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO studio_notifications(account_id,job_id,channel,kind)
      SELECT NEW.account_id,NEW.id,channels.channel,'generation' FROM studio_preferences p
      CROSS JOIN LATERAL (VALUES ('telegram',p.telegram_notifications),('email',p.email_notifications)) channels(channel,enabled)
      WHERE p.account_id=NEW.account_id AND channels.enabled
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER studio_notify_generation AFTER UPDATE OF status ON generation_jobs FOR EACH ROW EXECUTE FUNCTION studio_queue_notification();
