-- Wanseetu private registration store (Cloudflare D1).
-- Do not execute against the central Google Sheet. Private applicant details are AES-GCM encrypted by the Worker.
CREATE TABLE IF NOT EXISTS courses (
  course_id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  audience TEXT NOT NULL CHECK(audience IN ('adult', 'child')),
  accepting_requests INTEGER NOT NULL DEFAULT 0 CHECK(accepting_requests IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS family_requests (
  request_id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_fingerprint TEXT NOT NULL,
  encrypted_payload TEXT NOT NULL,
  payload_iv TEXT NOT NULL,
  key_version TEXT NOT NULL DEFAULT 'v1',
  applicant_count INTEGER NOT NULL CHECK(applicant_count BETWEEN 1 AND 9),
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK(review_status IN ('pending_review','needs_info','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_family_requests_status_date ON family_requests(review_status,created_at);
-- No example applicants or real courses are inserted.
