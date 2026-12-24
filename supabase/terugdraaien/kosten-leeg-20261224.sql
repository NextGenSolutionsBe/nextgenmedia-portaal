-- 24 dec 2026, op vraag: alle kosten uit Kosten (cost_entries) weggehaald zodat de
-- zaakvoerders ze zelf opnieuw invullen in Financiële planning → Kosten.
-- Back-up: backup_voor_verbeterplan.cost_entries_20261224 (4 rijen, € 1.605).
-- Terugzetten (wat intussen opnieuw ingevuld is blijft staan):
insert into public.cost_entries
select * from backup_voor_verbeterplan.cost_entries_20261224
on conflict (id) do nothing;
