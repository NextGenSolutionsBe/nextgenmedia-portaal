-- Terugdraaien versie 3, fase 7: de scheduler stoppen. De kolommen blijven (ze bevatten enkel de koppeling met Metricool).
SELECT cron.unschedule('metricool-plannen');
