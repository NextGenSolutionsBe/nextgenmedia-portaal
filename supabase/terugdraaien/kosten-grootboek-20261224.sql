-- Terugdraaien: de 25 kosten uit de grootboekhistoriek (Historiek_grootboekrekeningen_24122026.xlsx),
-- op 24 dec 2026 in cost_entries gezet met bron = 'grootboek'. Raakt geen andere kost.
delete from public.cost_entries where bron = 'grootboek' and bron_sleutel like 'gb:CFAK-%';
-- De kosten van vóór die dag terugzetten: supabase/terugdraaien/kosten-leeg-20261224.sql
