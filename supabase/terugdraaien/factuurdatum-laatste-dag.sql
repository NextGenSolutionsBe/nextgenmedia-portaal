-- Terugdraaien van de eenmalige opkuis van 21 dec 2026 (op vraag):
--  · 104 facturen bij Te factureren van de 1ste naar de laatste dag van de maand
--    (uren van MC Development: 1 jan 2027 -> 31 dec 2026), vervaldatum mee verschoven
--  · 16 facturen van het verwijderde contract van Aretis (49d10bdd…) geannuleerd
--  · 6 maandreeksen invoice_day 'first' -> 'last'
--  · 2 maandrijen (Apex Fuel 2026-12, TM Technics 2027-01) billing_date mee
-- De back-ups staan in schema backup_voor_verbeterplan. UMDV is niet aangeraakt.

begin;

update invoices i set
  invoice_date = b.invoice_date,
  due_date = b.due_date,
  invoice_month = b.invoice_month,
  status = b.status,
  cancelled_at = b.cancelled_at,
  cancelled_by_email = b.cancelled_by_email,
  status_reden = b.status_reden,
  updated_at = now()
from backup_voor_verbeterplan.invoices_factuurdatum_20261221 b
where i.id = b.id;

update recurring_invoices r set invoice_day = b.invoice_day, updated_at = now()
from backup_voor_verbeterplan.recurring_invoices_factuurdag_20261221 b
where r.id = b.id;

update recurring_invoice_months m set billing_date = b.billing_date, updated_at = now()
from backup_voor_verbeterplan.recurring_months_factuurdag_20261221 b
where m.id = b.id;

commit;
