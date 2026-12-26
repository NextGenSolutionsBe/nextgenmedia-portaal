-- Terugdraaien versie 3, fase 5 (verkoop). Er werd geen bestaande data omgezet of verwijderd.
-- De app werkt zonder deze kolommen en tabellen verder zoals vroeger (veerkrachtige writes).
-- Let op: wie dit draait, verliest getekende rapporten, klantcalls en doorverwijzingen.

-- Werking: de toegevoegde aannames en klantcontact weer weg (enkel als ze nog de beginwaarden hebben).
UPDATE app_settings SET value = value - 'klantcontact' WHERE key = 'werking' AND value->'klantcontact'->>'call_vanaf_dag' = '20';
UPDATE app_settings SET value = jsonb_set(value, '{doelen,aannames}', (value->'doelen'->'aannames') - 'voorstel_audit_goed' - 'omzet_per_klant'
  || jsonb_build_object('voorstel_audit', null, 'audit_implementatie', null), true)
WHERE key = 'werking' AND value->'doelen'->'aannames'->>'voorstel_audit' = '15' AND value->'doelen'->'aannames'->>'audit_implementatie' = '70';

-- DROP TABLE IF EXISTS doorverwijzingen;
-- DROP TABLE IF EXISTS klant_calls;
-- DROP TABLE IF EXISTS ngs_rapport_links;
-- ALTER TABLE ngs_workflows DROP COLUMN IF EXISTS klant_gekozen;
-- ALTER TABLE sales_appointments DROP COLUMN IF EXISTS gezet_door;
-- ALTER TABLE ngs_deals DROP COLUMN IF EXISTS beslist_alleen, DROP COLUMN IF EXISTS beslisser_naam, DROP COLUMN IF EXISTS beslisser_functie,
--   DROP COLUMN IF EXISTS gezet_door, DROP COLUMN IF EXISTS rapport_getekend_op, DROP COLUMN IF EXISTS rapport_getekend_door,
--   DROP COLUMN IF EXISTS rapport_getekend_via, DROP COLUMN IF EXISTS rapport_bestelbon, DROP COLUMN IF EXISTS rapport_getekend_notitie,
--   DROP COLUMN IF EXISTS rapport_akkoord_details, DROP COLUMN IF EXISTS rapport_handtekening_pad, DROP COLUMN IF EXISTS rapport_geopend_op;
-- De bucket ngs-rapporten blijft (handtekeningen); leegmaken kan enkel via de opslag-API.
