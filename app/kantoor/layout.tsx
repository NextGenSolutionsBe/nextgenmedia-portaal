import { Meldingen } from '@/components/ui/meldingen'
import { AppGevoel } from '@/components/app-gevoel'

export default function KantoorLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Meldingen />
      <AppGevoel />
      {children}
    </>
  )
}
