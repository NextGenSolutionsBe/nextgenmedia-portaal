-- Terugdraaien: budget vanaf een maand (Uitgaven vennoten, 24 dec 2026).
-- Eerst nakijken of er rijen met soort = 'vanaf' zijn; die tellen anders als gewoon extra budget.
-- select id, vennoten, maand, bedrag from public.vennoot_budget_extra where soort = 'vanaf';
alter table public.vennoot_budget_extra drop constraint if exists vennoot_budget_extra_soort_check;
alter table public.vennoot_budget_extra drop column if exists soort;
