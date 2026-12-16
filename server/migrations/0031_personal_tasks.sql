-- Each person's private task lists and tasks. Every row belongs to one person, so the owner is
-- part of each key and no query reaches another person's rows by ID.

CREATE TABLE personal_lists (
  owner_id TEXT NOT NULL REFERENCES actors (id),
  id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  color TEXT NOT NULL CHECK (length(color) = 7),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, id)
) STRICT;

CREATE TABLE personal_tasks (
  owner_id TEXT NOT NULL REFERENCES actors (id),
  id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  notes TEXT NOT NULL,
  completed_at TEXT,
  important INTEGER NOT NULL CHECK (important IN (0, 1)),
  priority TEXT NOT NULL CHECK (priority IN ('', 'urgent', 'high', 'medium', 'low')),
  -- NULL is the inbox, which is not a stored list.
  list_id TEXT,
  due_date TEXT,
  scheduled_date TEXT,
  scheduled_start_minutes INTEGER CHECK (scheduled_start_minutes BETWEEN 0 AND 1439),
  estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes BETWEEN 1 AND 1440),
  subtasks TEXT NOT NULL CHECK (json_valid(subtasks) AND json_type(subtasks) = 'array'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, list_id) REFERENCES personal_lists (owner_id, id)
) STRICT;
