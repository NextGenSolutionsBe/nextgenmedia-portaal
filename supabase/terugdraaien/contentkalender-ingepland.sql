-- Terugdraaien: knop Ingepland in de contentkalender (21 dec 2026).
-- Enkel de twee kolommen; de code leest ze veerkrachtig (zonder kolommen = niets ingepland).
-- Het label "Ingepland" van Immo Hrd werd nooit aangeraakt.
alter table public.social_content_items drop column if exists ingepland_door;
alter table public.social_content_items drop column if exists ingepland_op;
-- De kleur van de vakjes stond bij Immo Hrd en Verheyen nv op 'status' (zelf terug te zetten via "Kleur vakjes"):
-- update public.content_kalender_stijl set blok_kleur = 'status' where client_id in ('7d02e024-c2a8-44a6-9747-285ce31c1286', '1010a71d-05f2-4887-8bf6-906aaa8a847e');
