-- Terugdraaien: security review van 25 dec 2026 (rang van "geen interesse", opslaglimieten, tabellen met geheimen).
CREATE OR REPLACE FUNCTION public.harrie_stage_rang(fase text)
RETURNS int LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE fase
    WHEN 'outbound' THEN 10 WHEN 'inbound' THEN 10 WHEN 'to_contact' THEN 10
    WHEN 'gebeld' THEN 20 WHEN 'email_verstuurd' THEN 20
    WHEN 'contacted_call' THEN 20 WHEN 'contacted_linkedin' THEN 20 WHEN 'contacted_mail' THEN 20 WHEN 'email_sent' THEN 20
    WHEN 'opvolgen' THEN 30 WHEN 'email_after_call' THEN 30 WHEN 'max_pogingen' THEN 30
    WHEN 'afspraak' THEN 50 WHEN 'appointment' THEN 50
    WHEN 'voorstel' THEN 60
    WHEN 'verloren' THEN 90 WHEN 'not_interested' THEN 90 WHEN 'lost' THEN 90
    WHEN 'gewonnen' THEN 99 WHEN 'won' THEN 99
    ELSE 0 END;
$fn$;
UPDATE storage.buckets SET file_size_limit = NULL WHERE id = 'client-uploads';
UPDATE storage.buckets SET allowed_mime_types = NULL WHERE id = 'marketing';
GRANT ALL ON public.cron_geheimen, public.sales_calendar_connections, public.aankoop_gmail, public.lead_bronnen, public.ag_clickup_bronnen, public.personeel_gevoelig, public.login_codes, public.klant_activaties, public.mcp_oauth_codes, public.mcp_oauth_tokens TO anon, authenticated;
