CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50),
  avatar_id uuid,
  website text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'reader' CHECK (role IN ('reader','moderator','owner')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','banned','deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_single_owner ON users(role) WHERE role = 'owner';

CREATE TABLE user_emails (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  email text UNIQUE NOT NULL CHECK (email = lower(email)),
  verified_at timestamptz NOT NULL
);
CREATE TABLE password_credentials (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  hash text NOT NULL
);
CREATE TABLE oauth_identities (
  provider text NOT NULL,
  subject text NOT NULL,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (provider, subject),
  UNIQUE (user_id, provider)
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  digest text UNIQUE NOT NULL,
  device text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE verification_tokens (
  purpose text NOT NULL,
  identity text NOT NULL,
  digest text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  PRIMARY KEY (purpose, identity)
);
CREATE INDEX verification_expiry ON verification_tokens(expires_at);
CREATE TABLE user_preferences (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  email_enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE mfa_credentials (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  encrypted_secret text NOT NULL,
  recovery_hashes text[] NOT NULL,
  last_step bigint NOT NULL
);
