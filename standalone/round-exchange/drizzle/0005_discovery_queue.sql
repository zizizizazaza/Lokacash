CREATE TABLE discovery_queue(url TEXT PRIMARY KEY, source TEXT NOT NULL, due INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0);
CREATE INDEX discovery_queue_due ON discovery_queue(due,source);
