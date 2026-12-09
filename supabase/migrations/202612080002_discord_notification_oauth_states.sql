-- Test database only until release approval.
BEGIN;
CREATE TABLE public.discord_notification_oauth_states (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid NOT NULL UNIQUE,
  discord_id text NOT NULL CHECK (discord_id ~ '^[0-9]{17,20}$'),
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.discord_notification_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.discord_notification_oauth_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.discord_notification_oauth_states TO service_role;
COMMIT;
