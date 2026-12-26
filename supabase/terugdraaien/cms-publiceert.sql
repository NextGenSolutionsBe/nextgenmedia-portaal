-- Terugdraaien van "per klant één publicatie tegelijk". De app werkt ook zonder deze kolom (zoals vroeger).
ALTER TABLE public.clients DROP COLUMN IF EXISTS cms_publiceert_op;
