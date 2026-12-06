-- Werkopdrachten terugdraaien (29 nov 2026). Haalt de tabellen weg; de bestanden in de
-- bucket werkopdrachten blijven staan tot je ze zelf verwijdert. Geen andere tabel verandert.
DROP TABLE IF EXISTS public.werkopdracht_events;
DROP TABLE IF EXISTS public.werkopdracht_uren;
DROP TABLE IF EXISTS public.werkopdracht_bestanden;
DROP TABLE IF EXISTS public.werkopdracht_taken;
DROP TABLE IF EXISTS public.werkopdracht_fases;
DROP TABLE IF EXISTS public.werkopdracht_mensen;
DROP TABLE IF EXISTS public.werkopdrachten;

-- Ronde 2 (29 nov 2026): links, updates en feedback.
ALTER TABLE public.werkopdracht_bestanden DROP COLUMN IF EXISTS update_id;
DROP TABLE IF EXISTS public.werkopdracht_updates;
ALTER TABLE public.werkopdrachten DROP COLUMN IF EXISTS links;
UPDATE storage.buckets SET file_size_limit = 209715200 WHERE id = 'werkopdrachten';
