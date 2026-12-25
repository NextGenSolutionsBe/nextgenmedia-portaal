-- Terugdraaien: security review van 25 dec 2026 (types in de bucket documenten en unieke factuurnummers).
UPDATE storage.buckets SET allowed_mime_types = ARRAY['application/pdf','image/png','image/jpeg','image/webp','text/plain','text/csv','text/markdown','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation'] WHERE id = 'documenten';
DROP INDEX IF EXISTS public.invoices_extern_factuurnummer_uniek;
DROP INDEX IF EXISTS public.recurring_invoice_months_extern_factuurnummer_uniek;
