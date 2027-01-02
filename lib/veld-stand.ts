/**
 * Hoe een e-mailveld eruitziet terwijl je typt: leeg (niets), goed of fout. Enkel om te tonen; of een adres aanvaard wordt,
 * beslist de server. Ruim genoeg voor elk gewoon adres: iets, een @, een domein met een punt, zonder spaties.
 */
export function emailStand(waarde: string, meerdere = false): '' | 'goed' | 'fout' {
  const delen = (meerdere ? waarde.split(',') : [waarde]).map((d) => d.trim()).filter(Boolean)
  if (!delen.length) return ''
  return delen.every((d) => /^[^\s@<>(),;]+@[^\s@<>(),;.]+(\.[^\s@<>(),;.]+)+$/.test(d)) ? 'goed' : 'fout'
}
