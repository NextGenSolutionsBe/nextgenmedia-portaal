-- Boekhouding & Fiscaal terugdraaien (20 dec 2026).
-- Let op: dit gooit alle fiscale taken weg (bedragen, notities, checklists). Enkel doen als dat echt de bedoeling is.
-- De spiegels in de agenda (ag_items met bron_ref 'fiscaal:%') blijven staan; in de prullenbak zetten kan zo:
--   update public.ag_items set verwijderd_op = now(), verwijderd_door = 'Terugdraaien fiscaal' where bron_ref like 'fiscaal:%' and verwijderd_op is null;
-- De space "Boekhouding & Fiscaal" en zijn lijsten blijven ook staan (in de agenda zelf naar de prullenbak te zetten).
drop table if exists public.fiscale_taken;
delete from public.app_settings where key = 'fiscaal';
