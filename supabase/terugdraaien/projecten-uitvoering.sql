-- Terugdraaien: Projecten, het werk na de Pipeline (30 nov 2026).
-- Haalt enkel weg wat toen bijkwam. De Pipeline (opdrachten), contracten en al de rest blijven.
-- Let op: de kaarten op Projecten en hun notities gaan hiermee verloren; maak eerst een kopie als ze nog nodig zijn:
--   create table backup_voor_verbeterplan.uitvoering_kaarten_kopie as select * from public.uitvoering_kaarten;
--   create table backup_voor_verbeterplan.uitvoering_notities_kopie as select * from public.uitvoering_notities;
drop table if exists public.uitvoering_notities;
drop table if exists public.uitvoering_kaarten;
alter table public.contracts drop constraint if exists contracts_ngs_soort_check;
alter table public.contracts drop column if exists ngs_soort;
delete from public.app_settings where key = 'uitvoering_fases';
