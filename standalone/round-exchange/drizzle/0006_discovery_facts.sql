ALTER TABLE discovery_projects ADD COLUMN founder TEXT;
ALTER TABLE discovery_projects ADD COLUMN founder_source TEXT;
ALTER TABLE discovery_projects ADD COLUMN mrr REAL;
ALTER TABLE discovery_projects ADD COLUMN growth REAL;
ALTER TABLE discovery_projects ADD COLUMN metric_source TEXT;
ALTER TABLE discovery_projects ADD COLUMN metric_date TEXT;
UPDATE discovery_projects SET founder='Girish Kotte', founder_source='https://wysera.ai/company' WHERE domain='wysera.ai';
UPDATE discovery_projects SET founder='Mathias', founder_source='https://rewritebar.com/' WHERE domain='rewritebar.com';
