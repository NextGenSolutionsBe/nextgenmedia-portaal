-- Terugdraaien: invulvelden voor ons (29 nov 2026).
-- De velden zelf staan in contracts.detected_fields (wie = 'ons'); zonder deze kolom
-- blijven de waarden in het event 'tegengetekend' en op de getekende pdf.
ALTER TABLE public.contracts DROP COLUMN IF EXISTS ons_veld_waarden;
