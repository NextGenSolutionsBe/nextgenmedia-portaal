-- Terugdraaien van het blok Onderhoud op een contract (2 jan 2027). De reeksen en facturen zelf blijven staan.
-- Eerst de app terugzetten naar een versie zonder dit blok, dan pas dit uitvoeren.
drop function if exists public.onderhoud_schuif(uuid, jsonb, jsonb, jsonb, text[], uuid[], jsonb, jsonb, text, integer, text);
alter table public.recurring_invoices drop column if exists soort;

-- De facturen van Apex Fuel terug op de datums van vóór 2 jan 2027: uit backup_voor_verbeterplan.
-- update public.recurring_invoice_months m set month = b.month, billing_date = b.billing_date from backup_voor_verbeterplan.onderhoud_maanden_20270102 b where b.id = m.id;
-- update public.invoices i set invoice_date = b.invoice_date, invoice_month = b.invoice_month, due_date = b.due_date, periode = b.periode from backup_voor_verbeterplan.onderhoud_facturen_20270102 b where b.id = i.id;
-- update public.recurring_invoices r set start_month = b.start_month, end_month = b.end_month, invoice_day = b.invoice_day from backup_voor_verbeterplan.onderhoud_reeksen_20270102 b where b.id = r.id;
