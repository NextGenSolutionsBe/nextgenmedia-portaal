-- Terugdraaien: tijd, kost per uur en rendabiliteit op Projecten (4 dec 2026).
-- De maanditems met uren blijven gewone facturen bij Te factureren (sleutel uren:<kaart>:<maand>);
-- die haal je, als dat moet, met de hand weg in Facturen. Niets anders hangt aan deze tabellen.
DROP TABLE IF EXISTS public.project_facturen;
DROP TABLE IF EXISTS public.project_uren;
ALTER TABLE public.uitvoering_kaarten DROP CONSTRAINT IF EXISTS uitvoering_kaarten_facturatie_soort_check;
ALTER TABLE public.uitvoering_kaarten DROP COLUMN IF EXISTS facturatie_soort;
ALTER TABLE public.uitvoering_kaarten DROP COLUMN IF EXISTS uurtarief;
ALTER TABLE public.uitvoering_kaarten DROP COLUMN IF EXISTS projectwaarde;
