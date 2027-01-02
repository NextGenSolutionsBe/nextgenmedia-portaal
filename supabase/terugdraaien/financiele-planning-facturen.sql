-- Terugdraaien: zelf ingevoerde facturen in de financiële planning (24 dec 2026).
-- Raakt geen enkele factuur in Facturen. Bewaar eerst wat er in staat:
--   create table backup_voor_verbeterplan.financiele_planning_facturen_bak as select * from public.financiele_planning_facturen;
drop table if exists public.financiele_planning_facturen;
