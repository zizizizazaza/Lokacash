CREATE TABLE operating_metrics (
 domain TEXT NOT NULL REFERENCES discovery_projects(domain), kind TEXT NOT NULL,
 month TEXT NOT NULL, amount REAL NOT NULL, total REAL NOT NULL, source TEXT NOT NULL,
 published TEXT NOT NULL, PRIMARY KEY(domain,kind,month)
);
