-- Terugdraaien van "Security review, ronde 2" (25 dec 2026). De code werkt ook zonder.
drop function if exists public.logboek_groepen(text[]);
drop index if exists public.recurring_invoices_aanmaak_sleutel_uniek;
alter table public.recurring_invoices drop column if exists aanmaak_sleutel;
