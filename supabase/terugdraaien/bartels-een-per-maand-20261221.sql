-- Terugdraaien: Metaalwerken Bartels, één keer € 979 en één keer € 700 per maand (21 dec 2026, op vraag).
-- Wat er gebeurde: de 24 facturen van "Social media & meta ads contract 2027" schoven op
-- (social media één maand, Meta-advertenties twee maanden) en termijn 3/3 van de oude
-- Advertising Samenwerkingsovereenkomst ging van 31 dec 2026 naar 31 jan 2027.
-- Enkel factuurdatum, maand en vervaldatum; bedragen, omschrijving, periode en contract bleven.
-- Niets verwijderd of geannuleerd. Back-up: backup_voor_verbeterplan.invoices_bartels_20261221 (25 rijen).

begin;

update invoices i set
  invoice_date = b.invoice_date,
  invoice_month = b.invoice_month,
  due_date = b.due_date,
  updated_at = now()
from backup_voor_verbeterplan.invoices_bartels_20261221 b
where b.id = i.id and i.status = 'te_versturen';

commit;
