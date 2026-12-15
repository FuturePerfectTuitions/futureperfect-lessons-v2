CREATE TABLE IF NOT EXISTS vr_launch_grants (
 code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, portal_session_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL, code_expiry INTEGER NOT NULL, session_expiry INTEGER NOT NULL,
 grant_hash TEXT UNIQUE, redeemed_at INTEGER, revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS vr_launch_grant_user ON vr_launch_grants(user_id,session_expiry);

CREATE INDEX IF NOT EXISTS vr_launch_grant_session ON vr_launch_grants(portal_session_hash,session_expiry);
CREATE TABLE IF NOT EXISTS vr_portal_logout_revocations (
 session_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, revoked_at INTEGER NOT NULL
);
