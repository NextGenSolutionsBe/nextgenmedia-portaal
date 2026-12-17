import assert from 'node:assert/strict'
import { volgendFactuurnummer, naFactuurnummer, hoogsteFactuurnummer, reeksJaar, breedteVan, maakFactuurnummer } from '../lib/facturatie/factuurnummer'

// De reeks van de BV (10 dec 2026): startnummer 2027-0017 terwijl het nog 2026 is.
assert.equal(reeksJaar(2026, '2027-0017'), 2027)
assert.equal(reeksJaar(2026, '2026-130'), 2026)
assert.equal(reeksJaar(2027, '2026-130'), 2027)
assert.equal(reeksJaar(2026, null), 2026)
// Eerste voorstel = exact het startnummer, met vier cijfers.
assert.equal(volgendFactuurnummer(['2026-128', '2026-129'], 2026, '2027-0017'), '2027-0017')
// Daarna loopt het door in die reeks, vier cijfers blijven vier cijfers.
assert.equal(volgendFactuurnummer(['2026-129', '2027-0017'], 2026, '2027-0017'), '2027-0018')
assert.equal(volgendFactuurnummer(['2027-0017', '2027-0018'], 2027, '2027-0017'), '2027-0019')
// Iemand typte het zonder voorloopnul: telt als hetzelfde, breedte blijft vier.
assert.equal(volgendFactuurnummer(['2027-18'], 2026, '2027-0017'), '2027-0019')
// Een volgend jaar start opnieuw, met het formaat van de reeks.
assert.equal(volgendFactuurnummer(['2027-0145'], 2028, '2027-0017'), '2028-0001')
// In een facturatieronde: na het vorige item.
assert.equal(naFactuurnummer('2027-0017'), '2027-0018')
assert.equal(naFactuurnummer('2027-9999'), '2027-10000')
assert.equal(hoogsteFactuurnummer('2027-0017', '2027-0018'), '2027-0018')
assert.equal(hoogsteFactuurnummer('2027-0018', '2027-018'), '2027-0018')
assert.equal(hoogsteFactuurnummer(null, '2027-0017'), '2027-0017')
// Breedte lezen.
assert.equal(breedteVan('2027-0017'), 4)
assert.equal(breedteVan('2026-74'), 2)
assert.equal(breedteVan('onzin'), 0)
assert.equal(maakFactuurnummer(2027, 17, 4), '2027-0017')
assert.equal(maakFactuurnummer(2027, 17, 2), '2027-017')
console.log('factuurnummer-bv: ok')
