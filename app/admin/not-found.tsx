import Link from 'next/link'

/** Bestaat niet, of je mag het niet zien: hetzelfde scherm, met een weg terug. */
export default function NietGevonden() {
  return (
    <div className="card-base max-w-lg mx-auto mt-[12vh] text-center py-10">
      <h1 className="text-2xl font-semibold">Dit vinden we niet</h1>
      <p className="mt-2 text-sm text-gray-600">Het is verwijderd, verhuisd, of je hebt er geen toegang toe.</p>
      <Link href="/admin" className="btn-primary mt-6">Naar het Command Center</Link>
    </div>
  )
}
