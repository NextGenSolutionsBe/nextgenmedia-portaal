import { RolCijfer } from '@/components/ui/rol-cijfer'

export function Kpi({ label, value, sub, color, Icon }: {
  label: string; value: string; sub?: string; color?: string; Icon?: React.ElementType
}) {
  return (
    // Tegel zoals het voorbeelddashboard (9 dec 2026): icoon in een vakje, titel, het cijfer groot.
    <div className="tegel">
      <div className="tegel-kop">
        {Icon && <span className="icoon-chip"><Icon className={`h-4 w-4 ${color ?? ''}`} /></span>}
        <span className="tegel-titel">{label}</span>
      </div>
      <div className={`tegel-cijfer whitespace-nowrap !text-lg sm:!text-[26px] ${color ?? ''}`}><RolCijfer tekst={value} /></div>
      {sub && <div className="text-xs text-gray-500 -mt-1">{sub}</div>}
    </div>
  )
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div className="text-xs font-medium text-gray-500 mb-2">{children}</div>
}
