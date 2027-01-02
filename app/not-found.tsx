import Link from 'next/link'
import { Woordmerk } from '@/components/logo'
import { Lichtblad } from '@/components/ui/lichtblad'

/** Een adres dat niet bestaat (of dat je niet mag zien), buiten de admin en de klantapp. */
export default function NietGevonden() {
  return (
    <main className="relative min-h-screen overflow-hidden flex flex-col items-center justify-center gap-6 p-6 text-center">
      <Lichtblad opzij />
      <Woordmerk className="h-10" />
      <div>
        <h1 className="groot-cijfer">Deze pagina bestaat niet</h1>
        <p className="mt-2 text-sm text-gray-600">Misschien is de link verlopen, of klopt het adres niet helemaal.</p>
      </div>
      <Link href="/" className="btn-primary">Naar de app</Link>
    </main>
  )
}
