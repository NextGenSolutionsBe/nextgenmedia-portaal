-- Terugdraaien van "Een login leest de eigen rij niet meer rechtstreeks" (26 dec 2026).
-- Enkel nodig als iets buiten de app nog rechtstreeks met een team- of partnerlogin op de databank leest.
CREATE POLICY "staff self read" ON public.staff_members FOR SELECT TO authenticated USING (auth_user_id = auth.uid());
CREATE POLICY "ledger partner read own" ON public.partner_ledger_entries FOR SELECT TO authenticated USING (freelancer_id IN (SELECT id FROM public.freelancers WHERE user_id = auth.uid()));
CREATE POLICY "settlements partner read own" ON public.partner_settlements FOR SELECT TO authenticated USING (freelancer_id IN (SELECT id FROM public.freelancers WHERE user_id = auth.uid()));
CREATE POLICY "commission deals partner read" ON public.partner_commission_deals FOR SELECT TO authenticated USING (freelancer_id IN (SELECT id FROM public.freelancers WHERE user_id = auth.uid()));
CREATE POLICY "commission sales partner read" ON public.partner_commission_sales FOR SELECT TO authenticated USING (freelancer_id IN (SELECT id FROM public.freelancers WHERE user_id = auth.uid()));
CREATE POLICY "partner payments partner read" ON public.partner_payments FOR SELECT TO authenticated USING (freelancer_id IN (SELECT id FROM public.freelancers WHERE user_id = auth.uid()));
GRANT SELECT ON public.freelancers TO anon, authenticated;
