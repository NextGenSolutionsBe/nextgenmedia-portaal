-- Terugdraaien: klant van NextGenSolutions (13 dec 2026).
-- Enkel de kolom; niets anders hangt eraan. De app werkt ook zonder (dan staat er niets aangeduid).
ALTER TABLE public.clients DROP COLUMN IF EXISTS ngs_diensten;
