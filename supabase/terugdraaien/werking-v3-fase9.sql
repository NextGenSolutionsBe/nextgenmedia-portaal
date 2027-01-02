-- Terugdraaien versie 3, fase 9: de capaciteit van de bouwer weer leeg (niet ingesteld). De weektabel blijft.
UPDATE public.app_settings SET value = jsonb_set(value, '{capaciteit,0,dagen}', 'null'::jsonb) #- '{capaciteit,0,weekdagen}' WHERE key = 'werking';
UPDATE public.app_settings SET value = jsonb_set(value, '{capaciteit,0,tegelijk}', 'null'::jsonb) WHERE key = 'werking';
