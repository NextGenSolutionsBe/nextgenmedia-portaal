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

-- Ronde 3 (10 dec 2026): alle mappen, twijfel, overgeslagen, doormailen naar Clearfacts.
-- Eerst het doormailen uitzetten in de app (Naar Clearfacts → vinkje uit), dan eventueel:
-- drop table if exists public.aankoop_overgeslagen;
-- alter table public.aankoop_facturen drop constraint if exists aankoop_facturen_clearfacts_status_check;
-- alter table public.aankoop_facturen drop column if exists leverancier_btw, drop column if exists map, drop column if exists twijfel,
--   drop column if exists clearfacts_status, drop column if exists clearfacts_op, drop column if exists clearfacts_adres, drop column if exists clearfacts_fout,
--   drop column if exists clearfacts_pogingen, drop column if exists clearfacts_bezig_tot, drop column if exists clearfacts_door;
-- Bladwijzers van de andere mappen: delete from public.aankoop_factuur_scan where mailbox like '%#%';

-- Tijd per ronde (21 dec 2026): de kolom mag blijven staan (de app werkt ook zonder). Weghalen:
-- alter table public.aankoop_factuur_scan drop column if exists halverwege;
-- alter table public.aankoop_gmail drop column if exists halverwege;
