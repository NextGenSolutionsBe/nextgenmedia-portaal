import 'server-only'
import { PDFDocument } from 'pdf-lib'
import { MAX_PDF_MB } from '@/lib/upload'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

/** Een pad uit /api/admin/contracts/upload-link (enkel `opladen/<uuid>.pdf`). */
export const isOpgeladenPad = (v: unknown): v is string => typeof v === 'string' && /^opladen\/[0-9a-f-]{36}\.pdf$/i.test(v)

/** De rechtstreeks opgeladen pdf ophalen en nakijken (tot 10 MB, echt een pdf). */
export async function haalOpgeladenPdf(admin: Admin, pad: string): Promise<Uint8Array> {
  const { data, error } = await admin.storage.from('contracts').download(pad)
  if (error || !data) throw new Error('De PDF is niet (volledig) opgeladen. Probeer opnieuw.')
  const bytes = new Uint8Array(await data.arrayBuffer())
  if (!bytes.length) throw new Error('De PDF is leeg.')
  if (bytes.length > MAX_PDF_MB * 1024 * 1024) throw new Error(`PDF te groot — max ${MAX_PDF_MB} MB.`)
  if (Buffer.from(bytes.slice(0, 1024)).toString('latin1').indexOf('%PDF') === -1) throw new Error('Dit is geen PDF.')
  return bytes
}

export const PDF_BEVEILIGD = 'Deze PDF is beveiligd, daardoor kan er geen handtekening op. Bewaar ze zonder beveiliging en laad ze opnieuw op.'

/** pdf-lib weigert een beveiligde pdf, ook een die zonder wachtwoord opent. */
export const isBeveiligdePdf = (e: unknown): boolean => /is encrypted/i.test(e instanceof Error ? e.message : '')

/** Waarom er via de tekenlink nooit een handtekening op deze pdf kan; null = het kan. */
export async function waaromNietTeTekenen(bytes: Uint8Array): Promise<string | null> {
  try {
    if ((await PDFDocument.load(bytes)).getPageCount()) return null
  } catch (e) {
    if (isBeveiligdePdf(e)) return PDF_BEVEILIGD
  }
  return 'Deze PDF kunnen we niet openen. Sla hem opnieuw op als PDF en probeer nog eens.'
}

/** Het tijdelijke bestand weg, zodra de pdf op zijn vaste plaats staat. */
export async function ruimOpgeladenOp(admin: Admin, pad: string): Promise<void> {
  await admin.storage.from('contracts').remove([pad]).catch(() => null)
}

/**
 * Opgeladen pdf's die nooit een contract werden (venster gesloten na het kiezen
 * van een pdf): na twee dagen weg. Wat een contract werd, staat al op zijn vaste
 * plaats en is hier al opgeruimd; `opladen/` bevat enkel tijdelijke bestanden.
 */
export async function ruimVergetenOpgeladenOp(admin: Admin, max = 100): Promise<{ verwijderd: number }> {
  const { data, error } = await admin.storage.from('contracts').list('opladen', { limit: 1000, sortBy: { column: 'created_at', order: 'asc' } })
  if (error) throw new Error(error.message)
  const grens = Date.now() - 2 * 86_400_000
  const weg = ((data ?? []) as { name: string; id: string | null; created_at: string | null }[])
    .filter((f) => f.id && /^[0-9a-f-]{36}\.pdf$/i.test(f.name) && f.created_at && new Date(f.created_at).getTime() < grens)
    .slice(0, max).map((f) => `opladen/${f.name}`)
  if (weg.length) {
    const { error: e } = await admin.storage.from('contracts').remove(weg)
    if (e) throw new Error(e.message)
  }
  return { verwijderd: weg.length }
}
