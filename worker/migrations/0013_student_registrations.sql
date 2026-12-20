-- Private operational records. Never commit populated registrations or workbooks.
CREATE TABLE IF NOT EXISTS student_registrations (
  registration_id TEXT PRIMARY KEY,
  identity_key TEXT NOT NULL UNIQUE,
  portal_user_id_norm TEXT UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  parent_email TEXT NOT NULL,
  parent_name TEXT NOT NULL,
  parent_greeting TEXT NOT NULL,
  details_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_registration_search ON student_registrations(last_name, first_name);
