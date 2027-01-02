-- Terugdraaien van de eigen weergaven (2 jan 2027). Enkel bewaarde filterkeuzes, geen gegevens van klanten.
-- De schermen werken zonder deze tabel gewoon verder; enkel bewaren en tonen van eigen weergaven valt dan weg.
drop table if exists public.eigen_weergaven;
