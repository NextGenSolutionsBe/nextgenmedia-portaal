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

-- Tweede ronde (zelfde dag, op vraag): de dubbel van YES!talents staat terug op te_versturen
-- (zit al in het herstel hierboven, de back-up is van vóór het annuleren), FullyBooked kreeg
-- termijn 2/6 en het contract Grafisch ontwerp van Bartels kreeg zijn waarde en de verstuurde
-- factuur "Rebranding". Back-up: backup_voor_verbeterplan.contracten_facturen2_20261221.
update contracts set contract_waarde_excl = null
where id = '26b92031-4e83-41ed-88d5-45fa0f682984';
update invoices i set contract_id = null, contract_bedrag_excl = (b.rij->>'contract_bedrag_excl')::numeric, updated_at = now()
from backup_voor_verbeterplan.contracten_facturen2_20261221 b
where b.soort = 'invoice' and i.id = (b.rij->>'id')::uuid;
-- Termijn 2/6 van FullyBooked niet verwijderen maar annuleren (enkel zolang ze niet verstuurd is).
update invoices set status = 'geannuleerd', cancelled_at = now(), status_reden = 'Teruggedraaid: toegevoegd op 21 dec 2026.', updated_at = now()
where contract_id = '79d8ad57-7b41-4b86-b386-a53ff5e3c8d8' and description like '%termijn 2/6' and status = 'te_versturen';

commit;
