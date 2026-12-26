-- Terugdraaien van factuur_inhoud op de maanden van een reeks (25 dec 2026).
-- De app werkt ook zonder deze kolom; een gefactureerde maand toont dan weer de gegevens van de reeks zoals die nu is.
-- Eerst kijken of er iets in staat: SELECT recurring_id, month, factuur_inhoud FROM public.recurring_invoice_months WHERE factuur_inhoud IS NOT NULL;
ALTER TABLE public.recurring_invoice_months DROP COLUMN IF EXISTS factuur_inhoud;
