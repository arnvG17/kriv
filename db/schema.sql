BEGIN;

CREATE TABLE IF NOT EXISTS kriv_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub text NOT NULL UNIQUE,
  name text NOT NULL,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kriv_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES kriv_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS kriv_sessions_expiry ON kriv_sessions(expires_at);

CREATE TABLE IF NOT EXISTS kriv_editors (
  user_id uuid PRIMARY KEY REFERENCES kriv_users(id),
  city text NOT NULL,
  category text NOT NULL,
  languages text[] NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise BETWEEN 50000 AND 10000000),
  portfolio_title text NOT NULL,
  portfolio_url text NOT NULL,
  about text NOT NULL,
  linked_account text UNIQUE,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kriv_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES kriv_users(id),
  editor_id uuid NOT NULL REFERENCES kriv_editors(user_id),
  title text NOT NULL,
  brief text NOT NULL,
  source_url text,
  source_upload_id uuid,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  seller_paise integer NOT NULL CHECK (seller_paise > 0 AND seller_paise <= amount_paise),
  linked_account text NOT NULL,
  stage text NOT NULL CHECK (stage IN ('offered','declined','brief','funded','review','revision','releasing','released','disputed','refunding','refunded')),
  version integer NOT NULL DEFAULT 0,
  order_id text UNIQUE,
  payment_id text UNIQUE,
  transfer_id text UNIQUE,
  refund_id text UNIQUE,
  settlement text,
  hold_until timestamptz,
  order_attempted_at timestamptz,
  reconciled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (buyer_id <> editor_id)
);

CREATE INDEX IF NOT EXISTS kriv_projects_buyer ON kriv_projects(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS kriv_projects_editor ON kriv_projects(editor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS kriv_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES kriv_projects(id),
  action text NOT NULL,
  note text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kriv_events_project ON kriv_events(project_id, id);

CREATE TABLE IF NOT EXISTS kriv_uploads (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES kriv_projects(id),
  version integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('source','preview','final')),
  object_name text NOT NULL UNIQUE,
  content_type text NOT NULL,
  expected_size bigint NOT NULL CHECK (expected_size > 0),
  generation text,
  checksum text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kriv_submissions (
  project_id uuid NOT NULL REFERENCES kriv_projects(id),
  version integer NOT NULL,
  preview_id uuid NOT NULL UNIQUE REFERENCES kriv_uploads(id),
  final_id uuid NOT NULL UNIQUE REFERENCES kriv_uploads(id),
  PRIMARY KEY (project_id, version)
);

-- Preserve the provider of existing media; old GCS records must never be read from R2.
ALTER TABLE kriv_uploads ADD COLUMN IF NOT EXISTS storage_provider text NOT NULL DEFAULT 'gcs';
ALTER TABLE kriv_uploads ADD COLUMN IF NOT EXISTS provider_upload_id text;

CREATE TABLE IF NOT EXISTS kriv_webhooks (
  id text PRIMARY KEY,
  resource_id text NOT NULL,
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kriv_outbox (
  project_id uuid NOT NULL REFERENCES kriv_projects(id),
  operation text NOT NULL CHECK (operation IN ('release','refund')),
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  issued_at timestamptz,
  done_at timestamptz,
  last_error text,
  PRIMARY KEY (project_id, operation)
);

-- Existing provider-backed projects keep their payment history and rules.
ALTER TABLE kriv_projects ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'live' CHECK (payment_mode IN ('live','simulated'));
ALTER TABLE kriv_projects ALTER COLUMN linked_account DROP NOT NULL;
ALTER TABLE kriv_projects ADD COLUMN IF NOT EXISTS simulated_funded_at timestamptz;
ALTER TABLE kriv_projects ADD COLUMN IF NOT EXISTS simulated_released_at timestamptz;
ALTER TABLE kriv_projects ADD COLUMN IF NOT EXISTS approved_version integer;
ALTER TABLE kriv_projects ADD COLUMN IF NOT EXISTS approved_final_id uuid REFERENCES kriv_uploads(id);
ALTER TABLE kriv_uploads ADD COLUMN IF NOT EXISTS original_name text;
ALTER TABLE kriv_uploads ADD COLUMN IF NOT EXISTS storage_bucket text;
ALTER TABLE kriv_uploads ADD COLUMN IF NOT EXISTS storage_endpoint text;
ALTER TABLE kriv_uploads ADD COLUMN IF NOT EXISTS storage_version_id text;
ALTER TABLE kriv_uploads ADD COLUMN IF NOT EXISTS completion_fingerprint text;

ALTER TABLE kriv_projects ALTER COLUMN editor_id DROP NOT NULL;
ALTER TABLE kriv_projects ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE kriv_projects DROP CONSTRAINT IF EXISTS kriv_projects_stage_check;
ALTER TABLE kriv_projects ADD CONSTRAINT kriv_projects_stage_check
  CHECK (stage IN ('opening','offered','declined','brief','funded','review','revision','releasing','released','disputed','refunding','refunded'));
ALTER TABLE kriv_projects DROP CONSTRAINT IF EXISTS kriv_projects_opening_editor_check;
ALTER TABLE kriv_projects ADD CONSTRAINT kriv_projects_opening_editor_check
  CHECK ((stage = 'opening') = (editor_id IS NULL));
CREATE INDEX IF NOT EXISTS kriv_projects_jobs ON kriv_projects(published_at DESC) WHERE stage='opening' AND published_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS kriv_project_offers (
  project_id uuid NOT NULL REFERENCES kriv_projects(id),
  editor_id uuid NOT NULL REFERENCES kriv_editors(user_id),
  direction text NOT NULL CHECK (direction IN ('invite','apply')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, editor_id)
);

CREATE TABLE IF NOT EXISTS kriv_project_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES kriv_projects(id),
  editor_id uuid NOT NULL REFERENCES kriv_editors(user_id),
  author_id uuid NOT NULL REFERENCES kriv_users(id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kriv_messages_thread ON kriv_project_messages(project_id,editor_id,id DESC);

CREATE TABLE IF NOT EXISTS kriv_project_alerts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES kriv_users(id),
  project_id uuid NOT NULL REFERENCES kriv_projects(id),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS kriv_alerts_inbox ON kriv_project_alerts(user_id, id DESC) WHERE read_at IS NULL;

ALTER TABLE kriv_submissions ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
ALTER TABLE kriv_submissions ALTER COLUMN submitted_at SET DEFAULT now();

CREATE TABLE IF NOT EXISTS kriv_review_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  version integer NOT NULL,
  author_id uuid NOT NULL REFERENCES kriv_users(id),
  seconds double precision NOT NULL CHECK (seconds >= 0 AND seconds <= 86400),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id,version) REFERENCES kriv_submissions(project_id,version)
);
CREATE INDEX IF NOT EXISTS kriv_review_notes_project ON kriv_review_notes(project_id,version,created_at);

COMMIT;
