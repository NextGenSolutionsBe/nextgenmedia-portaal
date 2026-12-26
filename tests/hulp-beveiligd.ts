// Een echt beveiligde pdf (RC4, 128 bit) die zonder wachtwoord opent, zoals veel polissen en huurcontracten: lezen en
// afdrukken mag, aanpassen niet.
import { createHash } from 'node:crypto'
import { PDFDocument, PDFHexString, PDFRawStream } from 'pdf-lib'

const md5 = (...delen: Uint8Array[]) => { const h = createHash('md5'); for (const d of delen) h.update(d); return h.digest() }
function rc4(sleutel: Uint8Array, data: Uint8Array): Uint8Array {
  const s = Array.from({ length: 256 }, (_, i) => i), uit = new Uint8Array(data.length)
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + sleutel[i % sleutel.length]) & 255; [s[i], s[j]] = [s[j], s[i]] }
  for (let k = 0, i = 0, j = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; uit[k] = data[k] ^ s[(s[i] + s[j]) & 255] }
  return uit
}
const VUL = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex') // staat in de plaats van een leeg wachtwoord
const MAG = -44 // enkel lezen, kopiëren en afdrukken

export async function beveiligdePdf(tekst = 'Polis', paginas = 1): Promise<Uint8Array> {
  const gewoon = await PDFDocument.create()
  for (let i = 1; i <= paginas; i++) gewoon.addPage([595, 842]).drawText(`${tekst} ${i}`, { x: 50, y: 780, size: 12 })
  const pdf = await PDFDocument.load(await gewoon.save(), { updateMetadata: false }), { context } = pdf
  const id = md5(Buffer.from(tekst)), mag = Buffer.alloc(4); mag.writeInt32LE(MAG)
  const vijftig = (k: Buffer) => { for (let i = 0; i < 50; i++) k = md5(k); return k }
  const twintig = (k: Buffer, d: Uint8Array) => { for (let i = 0; i < 20; i++) d = rc4(k.map((b) => b ^ i), d); return Buffer.from(d) }
  const O = twintig(vijftig(md5(VUL)), VUL), sleutel = vijftig(md5(VUL, O, mag, id)), U = Buffer.concat([twintig(sleutel, md5(VUL, id)), Buffer.alloc(16)])
  for (const [ref, o] of context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream) context.assign(ref, PDFRawStream.of(o.dict, rc4(md5(sleutel, Buffer.from([ref.objectNumber & 255, ref.objectNumber >> 8, 0, 0, 0])), o.getContents())))
  }
  const hex = (b: Buffer) => PDFHexString.of(b.toString('hex'))
  context.trailerInfo.ID = context.obj([hex(id), hex(id)])
  context.trailerInfo.Encrypt = context.register(context.obj({ Filter: 'Standard', V: 2, R: 3, Length: 128, P: MAG, O: hex(O), U: hex(U) }))
  return pdf.save({ useObjectStreams: false })
}
