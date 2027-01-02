-- Terugdraaien versie 3, fase 2. Er werd niets verwijderd; enkel kolommen erbij en twee jobs uit.
-- De import en sync weer aan (en in lib/clickup.ts CLICKUP_UIT op false):
SELECT cron.alter_job(jobid, active := true) FROM cron.job WHERE jobname IN ('agenda-clickup', 'clickup-agenda-sync');
-- De nieuwe kolommen mogen blijven staan; ze zijn leeg of verwijzen naar bestaande agenda-items.
