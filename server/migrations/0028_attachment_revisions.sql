-- An attachment's file can be replaced from the app. Each replacement raises the revision, which
-- an edit must name so it cannot silently undo another. A replacement is stored under a fresh
-- object key; a NULL object_key means the object is still keyed by the attachment's ID.
ALTER TABLE attachments ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
ALTER TABLE attachments ADD COLUMN object_key TEXT CHECK (object_key IS NULL OR length(object_key) BETWEEN 1 AND 255);
