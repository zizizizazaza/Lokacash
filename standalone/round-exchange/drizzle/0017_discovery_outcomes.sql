CREATE TABLE IF NOT EXISTS discovery_outcomes (
  started_at TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  domain TEXT,
  outcome TEXT NOT NULL CHECK(outcome IN ('added','existing','skipped','retry')),
  PRIMARY KEY(started_at,source,url)
);
