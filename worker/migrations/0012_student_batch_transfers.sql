-- Durable transfer journal. No credentials or copied student history.
-- Apply only through the reviewed schema/deployment process.
CREATE TABLE IF NOT EXISTS student_batch_transfers (
  transfer_id TEXT PRIMARY KEY NOT NULL,
  target_id TEXT NOT NULL,
  reference_id TEXT NOT NULL CHECK (target_id <> reference_id),
  effective_date TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','complete')),
  guard_ok INTEGER NOT NULL DEFAULT 1 CHECK (guard_ok = 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_batch_transfer_pending
  ON student_batch_transfers(target_id) WHERE state = 'pending';
