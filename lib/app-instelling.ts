// Een waarde uit app_settings lezen om ze daarna aangepast terug te schrijven (of om ze te
// tonen in een formulier dat alles samen bewaart). Een leesfout is hier altijd een fout: met een
// lege waarde verdergaan zou bij het bewaren alles wissen wat iemand eerder koos.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export async function leesOmTeWijzigen(admin: Admin, sleutel: string): Promise<unknown> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', sleutel).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.value ?? null
}
