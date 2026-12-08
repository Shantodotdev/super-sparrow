-- The files each person has marked viewed in a pull request's built-in review. head_sha is the
-- pull request head when the file was marked viewed, so the reviewer can show only what changed
-- in a file since then.

CREATE TABLE github_pull_request_viewed_files (
  pull_request_id INTEGER NOT NULL REFERENCES github_pull_requests (id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES actors (id) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 1024),
  file_sha TEXT NOT NULL CHECK (length(file_sha) BETWEEN 1 AND 128),
  head_sha TEXT NOT NULL CHECK (length(head_sha) = 40),
  viewed_at TEXT NOT NULL,
  PRIMARY KEY (pull_request_id, person_id, path)
) STRICT;
