-- Terugdraaien: contract opsplitsen per dienst (Vesting, 14 dec 2026).
-- Eerst de code terugzetten. Wie op een opgesplitst contract tekende, tekent daarna opnieuw.
alter table public.vesting_contracten drop column if exists verdeling;
