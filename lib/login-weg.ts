// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { auth: { admin: { deleteUser: (id: string) => Promise<any> } } }

/**
 * Een login weghalen, bv. een nieuwe waarvan de rest mislukte. Supabase geeft een mislukking als antwoord terug, dus een
 * .catch() ziet ze niet. Bleef de login na een tweede poging staan, dan komt er een zin voor de melding terug (het
 * e-mailadres blijft dan bezet); anders een lege tekst.
 */
export async function haalLoginWeg(admin: Admin, userId: string): Promise<string> {
  for (let i = 0; i < 2; i++) {
    const fout = await admin.auth.admin.deleteUser(userId).then((r) => r?.error ?? null, (e: unknown) => e)
    if (!fout || /not found/i.test(String((fout as { message?: string }).message ?? ''))) return ''
    console.error('[login weghalen]', (fout as { message?: string }).message ?? fout)
  }
  return ' De login zelf bleef staan en houdt dit e-mailadres bezet.'
}
