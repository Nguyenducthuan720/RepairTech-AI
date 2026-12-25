import { Cpu, HardDrive, SearchCheck, ShieldCheck, Sparkles, Wrench, type LucideIcon } from 'lucide-react'
import type { ServiceTypeDef } from '@/types/domain'
import { cn } from '@/lib/utils'

const TYPE_ICONS: Record<ServiceTypeDef['code'], LucideIcon> = {
  MAINTENANCE: Sparkles,
  REPAIR: Wrench,
  UPGRADE: HardDrive,
  SOFTWARE_DATA: ShieldCheck,
  PRE_PURCHASE_INSPECTION: SearchCheck,
  PC_BUILD: Cpu,
}

export function ServiceTypeSelector({
  types,
  selected,
  onSelect,
}: {
  types: ServiceTypeDef[]
  selected: ServiceTypeDef['code']
  onSelect: (code: ServiceTypeDef['code']) => void
}) {
  return (
    <section className="bg-surface-container-lowest border border-outline-variant rounded-lg p-6 flex flex-col gap-4">
      <h2 className="font-headline text-lg font-bold text-on-surface">1. Chọn dịch vụ sửa chữa &amp; bảo trì</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {types.map(t => {
          const Icon = TYPE_ICONS[t.code] ?? Wrench
          const active = selected === t.code
          return (
            <button
              key={t.code}
              type="button"
              onClick={() => onSelect(t.code)}
              className={cn(
                'text-left h-full p-4 rounded border flex flex-col gap-1.5 transition-colors duration-100',
                active
                  ? 'border-primary bg-surface-container-low'
                  : 'border-outline-variant bg-surface-container-lowest hover:border-primary',
              )}
            >
              <Icon size={20} className={active ? 'text-primary' : 'text-secondary'} />
              <span className="font-title text-sm font-semibold text-on-surface">{t.name}</span>
              <span className="font-label text-xs text-on-surface-variant line-clamp-2">{t.description}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
