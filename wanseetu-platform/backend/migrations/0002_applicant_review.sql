-- Private review workflow. Run ONLY on an isolated Cloudflare D1 database.
-- Every applicant is reviewed separately; no student names or contact details in these rows.
-- The original encrypted family payload remains in family_requests.
CREATE TABLE IF NOT EXISTS family_applicants (
  applicant_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL REFERENCES family_requests(request_id) ON DELETE CASCADE,
  applicant_index INTEGER NOT NULL CHECK (applicant_index BETWEEN 0 AND 8),
  applicant_kind TEXT NOT NULL CHECK (applicant_kind IN ('adult','child')),
  course_id TEXT NOT NULL REFERENCES courses(course_id),
  review_status TEXT NOT NULL DEFAULT 'pending_review'
     CHECK(review_status IN ('pending_review','needs_info','approved','rejected')),
  decision_reason_code TEXT,
  reviewed_at TEXT,
  reviewer_subject_hash TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(request_id,applicant_index)
);
CREATE INDEX IF NOT EXISTS idx_family_applicants_request ON family_applicants(request_id);
CREATE INDEX IF NOT EXISTS idx_family_applicants_review ON family_applicants(review_status,created_at);

-- No free-text review notes: prevents accidentally storing names/phones.
CREATE TABLE IF NOT EXISTS review_audit (
  audit_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL,
  applicant_id TEXT NOT NULL,
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  decision_reason_code TEXT,
  reviewer_subject_hash TEXT NOT NULL,
  action_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_review_audit_applicant ON review_audit(applicant_id,action_at);

-- IMPORTANT migration note:
-- Existing family_requests rows are NOT backfilled automatically.
-- Backfill must be reviewed with a migration tool that decrypts privately,
-- never prints personal details and inserts only course IDs/kinds.
