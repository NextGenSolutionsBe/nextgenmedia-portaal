-- Terugdraaien van de controles van btw-nummers (2 jan 2027). Let op: de tabel is het bewijs dat de btw
-- terecht verlegd werd. Bewaar ze eerst: create table backup_voor_verbeterplan.btw_controles as table public.btw_controles;
drop table if exists public.btw_controles;
