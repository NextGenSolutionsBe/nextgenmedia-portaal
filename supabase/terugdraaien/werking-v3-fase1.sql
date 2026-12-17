-- Terugdraaien versie 3, fase 1. Data blijft: enkel de nieuwe kolommen en de reacties gaan weg.
-- Functieprofielen terugzetten: neem `oud` uit personeel_audit (reden 'Werking versie 3: beslissen en rollen').
UPDATE personeel p SET functieprofiel = a.oud
FROM personeel_audit a WHERE a.personeel_id = p.id AND a.reden = 'Werking versie 3: beslissen en rollen' AND a.entiteit = 'functieprofiel';
-- DROP TABLE IF EXISTS ritme_beslissing_reacties;  -- enkel als er geen reacties zijn die je wil houden
