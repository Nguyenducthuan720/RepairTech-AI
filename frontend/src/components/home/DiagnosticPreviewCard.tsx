import { CheckCircle2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DIAGNOSTIC_PRESETS, type QuickPresetKey } from './DiagnosticQuickForm'
import { PartImage } from '@/components/ui/PartImage'

const PREVIEW_IMAGES: Record<string, string> = {
  LAPTOP_BATTERY: '/api/v1/images/products/real-battery-dell.jpg',
  FAN: '/api/v1/images/products/real-fan-laptop.jpg',
  RAM: '/api/v1/images/products/ram-00191db432cba5344b1da5ee.jpg',
}

export function DiagnosticPreviewCard({
  presetKey,
  onBrowseParts,
  onBookRepair,
}: {
  presetKey: QuickPresetKey
  onBrowseParts: (categoryCode: string) => void
  onBookRepair: () => void
}) {
  const p = DIAGNOSTIC_PRESETS[presetKey].preview
  const previewImg = PREVIEW_IMAGES[p.partCategory] ?? null

  return (
    <article className="bg-inverse-surface text-inverse-on-surface rounded-xl p-6 flex flex-col gap-4 shadow-md">
      <header className="flex items-start justify-between gap-3 pb-4 border-b border-outline/40">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-secondary-container">{p.code}</span>
          <h2 className="font-headline text-lg font-bold text-inverse-on-surface leading-snug">{p.title}</h2>
          <p className="text-sm text-inverse-on-surface/80">{p.device}</p>
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary-container text-on-secondary-container font-label text-xs font-semibold shrink-0">
          <CheckCircle2 size={14} />
          <span>{p.priority}</span>
        </span>
      </header>

      <div className="flex flex-col gap-2">
        <p className="font-label text-xs text-inverse-on-surface/75">Nhóm linh kiện cần kiểm tra</p>
        <div className="flex items-center gap-3 p-3 rounded bg-surface-container-lowest text-on-surface border border-outline-variant">
          <PartImage
            imageUrl={previewImg}
            categoryCode={p.partCategory}
            alt={p.partLabel}
            className="w-14 h-14 object-contain rounded bg-white p-1 shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="font-title text-sm font-semibold text-on-surface">{p.partLabel}</div>
            <div className="font-mono text-xs text-on-surface-variant mt-0.5">Mã nhóm: {p.partCategory}</div>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 text-sm pt-1">
        <p className="text-inverse-on-surface/90">{p.advice}</p>
        <p className="text-xs text-inverse-on-surface/70 flex items-start gap-1.5">
          <ShieldAlert size={14} className="shrink-0 mt-0.5 text-tertiary-container" />
          <span>{p.note}</span>
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-outline/40">
        <Button variant="secondary" onClick={() => onBrowseParts(p.partCategory)}>
          Xem linh kiện
        </Button>
        <Button onClick={onBookRepair}>Đặt lịch kiểm tra</Button>
      </div>
    </article>
  )
}
