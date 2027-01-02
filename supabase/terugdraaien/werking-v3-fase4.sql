-- Terugdraaien werking versie 3, fase 4 (28 nov 2026): medewerkers. Enkel uitvoeren als het echt moet.
-- Alle kolommen en tabellen zijn additief en mogen blijven staan; oudere schermen lezen ze niet.
-- Wat verlof, ziekte, controles, verschuivingen en gebroken afspraken bewaarden, blijft zo bewaard.

-- 1. Gemiste deadlines niet meer bijhouden bij het verschuiven van een voorbije deadline:
DROP TRIGGER IF EXISTS ag_items_gemiste_deadline ON ag_items;
DROP FUNCTION IF EXISTS log_gemiste_deadline();

-- 2. Het concept "Onze waarden en afspraken" weghalen, enkel zolang het nog een concept is
--    (eens gepubliceerd hebben mensen het bevestigd en blijft het staan):
-- DELETE FROM werkinstructie_versies WHERE instructie_id IN (SELECT id FROM werkinstructies WHERE soort = 'afspraken' AND concept);
-- DELETE FROM werkinstructies WHERE soort = 'afspraken' AND concept;

-- 3. Wie bij Instellingen → Werking → Medewerkers iets aanpaste: die waarden staan in app_settings 'werking'
--    onder de sleutel 'medewerkers'. Weghalen = de beginwaarden:
-- UPDATE app_settings SET value = value - 'medewerkers' WHERE key = 'werking';
