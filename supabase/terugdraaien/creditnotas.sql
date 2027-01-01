-- Terugdraaien van de creditnota's (2 jan 2027). Zet eerst de vorige versie van de app terug.
-- Kijk daarna of er al creditnota's zijn: select * from public.invoices where credit_van is not null;
-- Die rijen blijven staan (negatief bedrag) en blijven dus tellen; enkel de verwijzing naar hun factuur gaat verloren.
-- Zijn er al verstuurd, bewaar de verwijzing dan eerst:
--   create table backup_voor_verbeterplan.creditnotas as select id, credit_van, credit_van_nummer, credit_van_datum, credit_reden from public.invoices where credit_van is not null;
drop index if exists public.invoices_credit_open_uniek;
drop index if exists public.invoices_credit_van_idx;
alter table public.invoices drop column if exists credit_reden;
alter table public.invoices drop column if exists credit_van_datum;
alter table public.invoices drop column if exists credit_van_nummer;
alter table public.invoices drop column if exists credit_van;
