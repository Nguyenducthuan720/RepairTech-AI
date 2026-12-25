import { Database, ShieldCheck, Sparkles, Wrench } from 'lucide-react'

export function TrustStrip({ totalProducts, modelCount }: { totalProducts: number; modelCount: number }) {
  const stats = [
    {
      icon: Sparkles,
      value: 'AI chuẩn kỹ thuật',
      label: 'Chẩn đoán từ tài liệu kỹ thuật đã kiểm duyệt',
      color: 'text-primary',
    },
    {
      icon: Database,
      value: totalProducts > 0 ? `${totalProducts.toLocaleString('vi-VN')} SKU` : 'Kho thời gian thực',
      label: 'Linh kiện PC & laptop đối chiếu tồn kho trực tiếp',
      color: 'text-secondary',
    },
    {
      icon: Wrench,
      value: '6 dịch vụ',
      label: 'Sửa chữa, bảo trì, nâng cấp, thẩm định & build PC',
      color: 'text-primary',
    },
    {
      icon: ShieldCheck,
      value: modelCount > 0 ? `${modelCount.toLocaleString('vi-VN')} model` : 'Bảo hành điện tử',
      label: 'Tự động phát hành phiếu bảo hành & lưu nhật ký',
      color: 'text-secondary',
    },
  ]

  return (
    <div className="bg-surface-container-lowest border-b border-outline-variant">
      <div className="max-w-[1280px] mx-auto px-6 py-5 grid grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6">
        {stats.map(s => {
          const Icon = s.icon
          return (
            <div key={s.label} className="flex items-start gap-3">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-surface-container-low shrink-0 mt-0.5">
                <Icon size={18} className={s.color} aria-hidden="true" />
              </span>
              <div className="flex flex-col min-w-0">
                <span className="font-headline text-base sm:text-lg font-bold text-on-surface tabular-nums leading-tight">
                  {s.value}
                </span>
                <span className="font-label text-xs text-on-surface-variant mt-0.5 leading-snug">
                  {s.label}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
