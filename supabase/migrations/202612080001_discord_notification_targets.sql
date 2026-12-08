-- Apply only to an isolated test database until release approval.
BEGIN;
CREATE TABLE public.discord_notification_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL CHECK (guild_id ~ '^[0-9]{17,20}$'),
  channel_id text NOT NULL CHECK (channel_id ~ '^[0-9]{17,20}$'),
  guild_name text NOT NULL CHECK (char_length(guild_name) BETWEEN 1 AND 100),
  channel_name text NOT NULL CHECK (char_length(channel_name) BETWEEN 1 AND 100),
  webhook_ciphertext text NOT NULL CHECK (char_length(webhook_ciphertext) > 0),
  registered_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, channel_id)
);
ALTER TABLE public.discord_notification_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.discord_notification_targets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.discord_notification_targets TO service_role;
-- No client policies: all access must pass through server-side authorization.
-- Existing notification reservation and login functions are deliberately unchanged.
COMMIT;
