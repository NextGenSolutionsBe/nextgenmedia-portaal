-- Terugdraaien: security review van 25 dec 2026 (handtekening bij een offerte en Remote control).
UPDATE storage.buckets SET allowed_mime_types = array_remove(allowed_mime_types, 'image/png') WHERE id = 'offertes';
CREATE OR REPLACE FUNCTION public.remote_mag_overnemen(p_apparaat uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  select exists (
    select 1 from public.remote_apparaten a
     where a.id = p_apparaat and a.ingetrokken_op is null
       and (a.eigenaar_id = auth.uid()
            or exists (select 1 from public.remote_toegang t where t.apparaat_id = a.id and t.gebruiker_id = auth.uid()))
  ) and public.remote_is_team(auth.uid())
$function$;
-- De code werkt ook zonder deze kolom.
ALTER TABLE public.remote_sessies DROP COLUMN IF EXISTS sleutel;
NOTIFY pgrst, 'reload schema';
