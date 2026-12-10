-- Aankoopfacturen terugdraaien (10 dec 2026). Eerst de planner stoppen;
-- tabel en opslag enkel weghalen als je de pdf's niet meer nodig hebt.
SELECT cron.unschedule('aankoopfacturen') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'aankoopfacturen');
-- DROP TABLE IF EXISTS public.aankoop_factuur_scan;
-- DROP TABLE IF EXISTS public.aankoop_facturen;
-- De bucket 'aankoopfacturen' leegmaken en verwijderen via de opslag-API (niet met SQL).

-- Ronde 2 (10 dec 2026): de nieuwe kolommen mogen blijven staan (niets hangt eraan
-- buiten deze module). Tabellen enkel weghalen als de Gmail-koppeling en de
-- lijst met portalen niet meer nodig zijn:
-- DROP TABLE IF EXISTS public.aankoop_gmail;
-- DROP TABLE IF EXISTS public.aankoop_portalen;
