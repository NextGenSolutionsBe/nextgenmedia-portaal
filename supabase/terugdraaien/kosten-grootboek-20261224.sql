-- De 25 kosten uit de grootboekhistoriek (Historiek_grootboekrekeningen_24122026.xlsx) stonden op
-- 24 dec 2026 even in cost_entries (bron = 'grootboek') en zijn dezelfde dag op vraag weer weggehaald:
-- in de planning komen ramingen per maand die de zaakvoerders zelf invullen.
-- Terugzetten (uit de back-up):
insert into public.cost_entries select * from backup_voor_verbeterplan.cost_entries_grootboek_20261224 on conflict (id) do nothing;
