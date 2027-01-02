-- Terugdraaien: security review van 25 dec 2026 (rechtstreekse toegang met een klant- of partnerlogin).
-- Enkel nodig als iets buiten de app nog rechtstreeks met een klantlogin op de databank leest.
CREATE POLICY "clients_own_read" ON public.clients FOR SELECT TO public USING (owner_user_id = auth.uid());
CREATE POLICY "clients_own_contracts" ON public.contracts FOR SELECT TO public USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "clients_own_service_contracts" ON public.service_contracts FOR SELECT TO public USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "clients_own_services" ON public.client_services FOR SELECT TO public USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "clients_own_content" ON public.social_content_items FOR SELECT TO public USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "blogs client read" ON public.blogs FOR SELECT TO authenticated USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "blog accounts client read" ON public.blog_accounts FOR SELECT TO authenticated USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "client tasks read own" ON public.client_tasks FOR SELECT TO authenticated USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "shoot client read own" ON public.shoot_briefings FOR SELECT TO authenticated USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "shoot fb client read own" ON public.shoot_briefing_feedback FOR SELECT TO authenticated USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "shoot ideas client read own" ON public.shoot_ideas FOR SELECT TO authenticated USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "clients_own_webdesign" ON public.webdesign_change_requests FOR ALL TO public USING (client_id IN (SELECT id FROM public.clients WHERE owner_user_id = auth.uid()));
CREATE POLICY "partner payments partner insert" ON public.partner_payments FOR INSERT TO authenticated WITH CHECK (freelancer_id IN (SELECT id FROM public.freelancers WHERE user_id = auth.uid()) AND status = 'pending');
GRANT EXECUTE ON FUNCTION public.claim_lead(uuid, uuid, text, integer) TO PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "portaal documenten enkel server" ON storage.objects;
