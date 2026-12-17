-- Terugdraaien van Remote control (13 dec 2026). Wist alle koppelingen en sessies.
-- De technische accounts van de laptops (auth.users met app_metadata.rol = 'remote_apparaat')
-- verwijder je best eerst via de app (Ontkoppelen) of de Auth-beheerpagina.
drop policy if exists "remote kanaal lezen" on realtime.messages;
drop policy if exists "remote kanaal schrijven" on realtime.messages;
drop function if exists public.remote_heartbeat(jsonb);
drop function if exists public.remote_sessie_update(uuid, text, text, text, jsonb);
drop table if exists public.remote_sessies;
drop table if exists public.remote_toegang;
drop table if exists public.remote_koppelcodes;
drop table if exists public.remote_apparaten;
drop function if exists public.remote_mag_kanaal(text);
drop function if exists public.remote_mag_overnemen(uuid);
drop function if exists public.remote_is_eigenaar(uuid);
drop function if exists public.remote_is_apparaat(uuid);
drop function if exists public.remote_is_team(uuid);
-- De bucket remote-agent-releases blijft staan (installers); leegmaken en verwijderen via Storage.
