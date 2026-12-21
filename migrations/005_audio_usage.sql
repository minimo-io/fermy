ALTER TABLE inference_usage ADD COLUMN audio_ms bigint NOT NULL DEFAULT 0 CHECK(audio_ms>=0);
