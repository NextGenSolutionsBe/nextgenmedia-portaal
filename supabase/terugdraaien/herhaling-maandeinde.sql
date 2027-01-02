-- Terugdraaien: terugkerende taken op het einde van de maand (25 dec 2026).
-- Zet de vorige functie terug: na 28 feb blijft een taak van de 31ste op de 28ste. Geen enkele taak verandert.
create or replace function public.ag_items_volgende_keer() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare
  stap interval;
  ref timestamptz;
  vandaag date := (now() at time zone 'Europe/Brussels')::date;
  n int := 1;
  nieuw_id uuid;
begin
  stap := case new.herhaling when 'dag' then interval '1 day' when 'week' then interval '7 days' when 'maand' then interval '1 month' when 'jaar' then interval '1 year' end;
  if stap is null then return new; end if;
  ref := coalesce(new.start_op, new.eind_op, new.deadline_op);
  if ref is null then
    ref := (vandaag::timestamp + interval '4 hours') at time zone 'Europe/Brussels';
  end if;
  while ((ref at time zone 'Europe/Brussels') + stap * n)::date < vandaag and n < 2000 loop
    n := n + 1;
  end loop;
  insert into public.ag_items (
    lijst_id, parent_id, soort, titel, beschrijving, beschrijving_json, status, urgent, prioriteit,
    start_op, eind_op, deadline_op, heel_dag, client_id, labels, kleur, locatie, meet_url, velden, prive,
    eigenaar_id, gemaakt_door, in_app_gewijzigd_op, volgorde, herhaling, herhaald_van
  ) values (
    new.lijst_id, new.parent_id, new.soort, new.titel, new.beschrijving, new.beschrijving_json, 'open', new.urgent, new.prioriteit,
    case when new.start_op is null then null else ((new.start_op at time zone 'Europe/Brussels') + stap * n) at time zone 'Europe/Brussels' end,
    case when new.eind_op is null and new.start_op is null and new.deadline_op is null then ((ref at time zone 'Europe/Brussels') + stap * n) at time zone 'Europe/Brussels'
         when new.eind_op is null then null else ((new.eind_op at time zone 'Europe/Brussels') + stap * n) at time zone 'Europe/Brussels' end,
    case when new.deadline_op is null then null else ((new.deadline_op at time zone 'Europe/Brussels') + stap * n) at time zone 'Europe/Brussels' end,
    case when new.start_op is null and new.eind_op is null and new.deadline_op is null then true else new.heel_dag end,
    new.client_id, new.labels, new.kleur, new.locatie, new.meet_url, new.velden, new.prive,
    new.eigenaar_id, 'Herhaling', now(), new.volgorde, new.herhaling, new.id
  )
  on conflict (herhaald_van) where herhaald_van is not null do nothing
  returning id into nieuw_id;
  if nieuw_id is not null then
    insert into public.ag_toegewezen (item_id, persoon_id)
      select nieuw_id, persoon_id from public.ag_toegewezen where item_id = new.id
      on conflict do nothing;
  end if;
  return new;
end $function$;
