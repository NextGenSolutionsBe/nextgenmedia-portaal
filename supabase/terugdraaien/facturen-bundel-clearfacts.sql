-- Terugdraaien: bundelen en verkoopfacturen naar Clearfacts (21 dec 2026).
-- Eerst elke bundel terug apart zetten in de app (knop "Terug apart" op de
-- hoofdfactuur), anders blijven de andere facturen op geannuleerd staan.
-- Controle: select id from public.invoices where gebundeld_in is not null;  -- moet leeg zijn
drop function if exists public.factuur_bundel(uuid, uuid[], uuid[], uuid[], numeric, numeric, numeric, numeric, text, text);
drop function if exists public.factuur_ontbundel(uuid, uuid[], numeric, numeric, numeric, numeric, text);
drop table if exists public.factuur_clearfacts;
-- De kolommen mogen blijven staan (leeg = niets gebundeld). Wil je ze toch weg:
-- alter table public.invoice_lines drop column if exists gebundeld_uit;
-- alter table public.invoices drop column if exists gebundeld_in, drop column if exists gebundeld_vorige_status, drop column if exists gebundeld_vorige_titel;
