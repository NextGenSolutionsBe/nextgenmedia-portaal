-- Terugdraaien: wat er over terugbellen op een lead stond bij "Geen interesse" (25 dec 2026). Ongedaan maken haalt de lead dan
-- enkel uit de prullenmand, zoals daarvoor.
ALTER TABLE public.abm_notities DROP COLUMN IF EXISTS vorige;
