CREATE TABLE discovery_rounds (
  round_id TEXT PRIMARY KEY REFERENCES shared_rounds(id),
  domain TEXT NOT NULL REFERENCES discovery_projects(domain)
);
CREATE INDEX discovery_rounds_domain ON discovery_rounds(domain);
