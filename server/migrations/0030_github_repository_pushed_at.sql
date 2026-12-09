-- When GitHub last received a push, so Settings can list the most recently active repositories first.
ALTER TABLE github_repositories ADD COLUMN pushed_at TEXT;
