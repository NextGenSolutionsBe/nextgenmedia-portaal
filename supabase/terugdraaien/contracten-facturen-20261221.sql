-- Terugdraaien: contracten tegenover facturen nagekeken op 21 dec 2026 (op vraag).
-- Wat er gebeurde: 9 facturen bij Te factureren op de maand gezet waar ze bij horen
-- (YES!talents, Metaalwerken Bartels ×4, FullyBooked ×4), 1 dubbel van YES!talents
-- geannuleerd (7de maand op een contract van 6), en de hostingreeks van Apex Fuel
-- aan het contract WEBSITE APEX FUEL gekoppeld. Niets verwijderd.
-- Back-ups: backup_voor_verbeterplan.invoices_contractcheck_20261221 (10 rijen) en
-- backup_voor_verbeterplan.recurring_invoices_contractcheck_20261221 (1 rij).

begin;

update invoices i set
  invoice_date = b.invoice_date,
  due_date = b.due_date,
  invoice_month = b.invoice_month,
  periode = b.periode,
  status = b.status,
  status_reden = b.status_reden,
  cancelled_at = b.cancelled_at,
  cancelled_by_email = b.cancelled_by_email,
  updated_at = now()
from backup_voor_verbeterplan.invoices_contractcheck_20261221 b
where b.id = i.id;

update recurring_invoices r set
  contract_id = b.contract_id,
  updated_at = now()
from backup_voor_verbeterplan.recurring_invoices_contractcheck_20261221 b
where b.id = r.id;

commit;
