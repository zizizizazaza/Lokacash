CREATE TABLE discovery_mrr_history (
 domain TEXT NOT NULL REFERENCES discovery_projects(domain),
 period TEXT NOT NULL,
 amount REAL NOT NULL CHECK(amount>=0),
 source TEXT NOT NULL,
 basis TEXT NOT NULL,
 PRIMARY KEY(domain,period)
);
INSERT INTO discovery_mrr_history
 SELECT domain,substr(metric_date,1,10),mrr,metric_source,'Founder disclosure'
 FROM discovery_projects WHERE domain='kolbo.ai' AND mrr IS NOT NULL;
INSERT INTO discovery_mrr_history SELECT domain,'2026-03-04',8600,'https://www.linkedin.com/posts/zohar-vanunu-a6b62828b_i-launched-kolboai-in-december-2025-3-months-activity-7434903837259390976-8g6k','Founder disclosure' FROM discovery_projects WHERE domain='kolbo.ai';
