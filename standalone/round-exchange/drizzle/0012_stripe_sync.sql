CREATE TABLE stripe_sources (
 domain TEXT PRIMARY KEY REFERENCES discovery_projects(domain),
 account TEXT UNIQUE NOT NULL,
 encrypted TEXT NOT NULL,
 checked_at TEXT NOT NULL,
 status TEXT NOT NULL
);
