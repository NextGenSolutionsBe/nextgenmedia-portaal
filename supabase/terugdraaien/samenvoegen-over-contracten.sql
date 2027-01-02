-- Terugdraaien: samenvoegen over contracten heen (21 dec 2026).
-- Zet factuur_bundel terug zoals ze was (enkel facturen van hetzelfde contract).
-- Wat al samengevoegd is blijft juist: elke gekopieerde regel heeft zijn eigen contract_id.
-- Terug apart (factuur_ontbundel) werkt zoals altijd.

create or replace function public.factuur_bundel(
  p_hoofd uuid, p_andere uuid[], p_hoofd_lijnen uuid[], p_andere_lijnen uuid[],
  p_excl numeric, p_incl numeric, p_contract numeric, p_vat numeric, p_titel text, p_door text
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  h public.invoices%rowtype;
  n integer;
  volg integer;
  toegevoegd integer;
begin
  if p_andere is null or coalesce(array_length(p_andere, 1), 0) = 0 then raise exception 'niets_te_bundelen'; end if;
  if p_hoofd = any(p_andere) then raise exception 'hoofd_in_andere'; end if;
  select * into h from public.invoices where id = p_hoofd for update;
  if not found then raise exception 'hoofd_niet_gevonden'; end if;
  if coalesce(h.status, '') in ('verstuurd', 'gefactureerd', 'betaald', 'geannuleerd', 'gecrediteerd') or h.gebundeld_in is not null or h.wacht_op is not null then
    raise exception 'hoofd_niet_open';
  end if;
  perform 1 from public.invoices where id = any(p_andere) order by id for update;
  select count(*) into n from public.invoices i
   where i.id = any(p_andere)
     and i.client_id is not distinct from h.client_id
     and i.contract_id is not distinct from h.contract_id
     and coalesce(i.bedrijf, '') = coalesce(h.bedrijf, '')
     and coalesce(i.status, '') not in ('verstuurd', 'gefactureerd', 'betaald', 'geannuleerd', 'gecrediteerd')
     and i.gebundeld_in is null and i.wacht_op is null
     and not exists (select 1 from public.invoices c where c.gebundeld_in = i.id);
  if n <> array_length(p_andere, 1) then raise exception 'andere_niet_open'; end if;
  if (select coalesce(array_agg(id order by id), '{}'::uuid[]) from public.invoice_lines where invoice_id = p_hoofd)
     <> (select coalesce(array_agg(x order by x), '{}'::uuid[]) from unnest(coalesce(p_hoofd_lijnen, '{}'::uuid[])) x) then
    raise exception 'regels_gewijzigd';
  end if;
  if (select coalesce(array_agg(id order by id), '{}'::uuid[]) from public.invoice_lines where invoice_id = any(p_andere))
     <> (select coalesce(array_agg(x order by x), '{}'::uuid[]) from unnest(coalesce(p_andere_lijnen, '{}'::uuid[])) x) then
    raise exception 'regels_gewijzigd';
  end if;

  select coalesce(max(volgnr), 0) into volg from public.invoice_lines where invoice_id = p_hoofd;
  insert into public.invoice_lines (invoice_id, recurring_id, volgnr, omschrijving, aantal, prijs_excl, btw_pct, classificatie, opmerking,
    artikel, eenheid, korting_pct, is_extra, korting_eur, contract_id, service_slug, bedrijf, dienst, gebundeld_uit)
  select p_hoofd, null, volg + row_number() over (order by array_position(p_andere, l.invoice_id), l.volgnr, l.created_at),
    l.omschrijving, l.aantal, l.prijs_excl, l.btw_pct, l.classificatie, l.opmerking,
    l.artikel, l.eenheid, l.korting_pct, l.is_extra, l.korting_eur, l.contract_id, l.service_slug, l.bedrijf, l.dienst, l.invoice_id
  from public.invoice_lines l where l.invoice_id = any(p_andere);
  get diagnostics toegevoegd = row_count;

  update public.invoices set
    amount_excl = p_excl, amount_incl = p_incl, contract_bedrag_excl = p_contract,
    vat_pct = coalesce(p_vat, vat_pct),
    gebundeld_vorige_titel = case when not exists (select 1 from public.invoices c where c.gebundeld_in = p_hoofd) then description else gebundeld_vorige_titel end,
    description = coalesce(nullif(btrim(p_titel), ''), description),
    updated_at = now()
  where id = p_hoofd;
  update public.invoices set gebundeld_vorige_status = status, status = 'geannuleerd', gebundeld_in = p_hoofd, updated_at = now()
  where id = any(p_andere);

  insert into public.invoice_wijzigingen (invoice_id, actie, veld, oud, nieuw, reden, actor_email)
  values (p_hoofd, 'aangepast', 'gebundeld', null, array_length(p_andere, 1) || ' factuur/facturen erbij, ' || toegevoegd || ' regel(s), ' || p_excl::text || ' excl. btw', null, p_door);
  insert into public.invoice_wijzigingen (invoice_id, actie, veld, oud, nieuw, reden, actor_email)
  select i.id, 'aangepast', 'gebundeld_in', null, p_hoofd::text, 'Samen op één factuur gezet', p_door from public.invoices i where i.id = any(p_andere);
  return toegevoegd;
end;
$$;

-- Terug apart: de gekopieerde regels gaan van de hoofdfactuur, de andere
-- facturen krijgen hun vorige status terug. Enkel zolang de hoofdfactuur open is.
revoke all on function public.factuur_bundel(uuid, uuid[], uuid[], uuid[], numeric, numeric, numeric, numeric, text, text) from public, anon, authenticated;
grant execute on function public.factuur_bundel(uuid, uuid[], uuid[], uuid[], numeric, numeric, numeric, numeric, text, text) to service_role;
