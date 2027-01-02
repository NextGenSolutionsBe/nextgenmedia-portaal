-- Terugdraaien versie 3, fase 3: bedrijfsnamen terug zoals ze waren.
update bedrijven b set naam = x->>'naam'
from app_settings s, jsonb_array_elements(s.value) x
where s.key = 'bedrijven_naam_backup_20261128' and b.slug = x->>'slug';
-- De rij 'werking' laten staan: ze bevat enkel de namen die vroeger in de code stonden.
