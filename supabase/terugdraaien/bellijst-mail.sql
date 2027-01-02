-- Terugdraaien: mail en afspraak aanvragen uit de bellijst (16 dec 2026).
-- Enkel deze twee tabellen; de mails zelf blijven in email_messages, de notities op de leads blijven.
drop table if exists public.bel_afspraak_aanvragen;
drop table if exists public.bel_afspraak_links;
