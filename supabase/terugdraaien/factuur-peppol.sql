-- Terugdraaien: verkoopfacturen via Peppol (16 dec 2026).
-- Enkel de tabel met wat via Peppol verstuurd werd. Facturen zelf werden nooit aangepast.
-- Let op: wat in Recommand verstuurd is, blijft daar en bij de klant.
drop table if exists public.factuur_peppol;
