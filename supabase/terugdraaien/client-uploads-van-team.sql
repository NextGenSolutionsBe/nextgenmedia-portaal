-- Terugdraaien: wie een bestand in een klantmap zette (25 dec 2026). De app leest dan weer enkel de login.
ALTER TABLE public.client_uploads DROP COLUMN IF EXISTS van_team;
