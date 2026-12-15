-- Archief van leads (15 dec 2026): eerst de twee functies weg (onderaan), dan deze kolommen.
alter table public.abm_bedrijven drop column if exists gearchiveerd_op, drop column if exists gearchiveerd_door;

-- Belklok en dubbels nakijken (15 dec 2026)
drop table if exists public.bel_klok;
alter table public.abm_bedrijven drop column if exists geen_dubbel;
alter table public.abm_bedrijven drop column if exists verwijderd_reden;

-- Terugdraaien: Verkoop, bellijsten (15 dec 2026).
-- De ABM-bedrijven en hun notities blijven; enkel wat de bellijsten toevoegden gaat weg.
drop function if exists public.abm_zoek_sleutels(text[], text[], text[], text[], text[], uuid);
drop function if exists public.abm_lijst_tellingen(date);
drop index if exists public.abm_bedrijven_lijst_idx;
drop index if exists public.abm_bedrijven_naam_sleutel_idx;
drop index if exists public.abm_bedrijven_web_sleutel_idx;
drop index if exists public.abm_bedrijven_tel_sleutel_idx;
drop index if exists public.abm_bedrijven_mail_sleutel_idx;
drop index if exists public.abm_bedrijven_btw_sleutel_idx;
drop index if exists public.abm_notities_abm_idx;
drop index if exists public.abm_notities_created_idx;
-- Bedrijven die via een bellijst binnenkwamen blijven staan (ze verschijnen dan in Account-based marketing).
alter table public.abm_bedrijven drop column if exists lijst_id, drop column if exists adres, drop column if exists extra,
  drop column if exists volgorde, drop column if exists geen_interesse_reden, drop column if exists opvolgen_uur,
  drop column if exists opvolgen_notitie, drop column if exists opvolgen_door, drop column if exists opvolgen_door_id,
  drop column if exists terugbel_taak_id, drop column if exists meeting_id, drop column if exists afspraak_op,
  drop column if exists afspraak_door, drop column if exists afspraak_door_id, drop column if exists gebeld_aantal,
  drop column if exists laatst_gebeld_op, drop column if exists laatst_gebeld_door, drop column if exists verwijderd_op,
  drop column if exists naam_sleutel, drop column if exists web_sleutel, drop column if exists tel_sleutel,
  drop column if exists mail_sleutel, drop column if exists btw_sleutel;
alter table public.abm_notities drop column if exists door_id;
drop table if exists public.abm_lijsten;
