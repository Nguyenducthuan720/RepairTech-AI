import { ArrowRight, ArrowUpRight, Cpu, HardDrive, PlugZap, Wrench } from 'lucide-react'
import type { PageRoute } from '@/types/domain'
import { Badge } from '@/components/ui/Badge'

export function CategoryPathways({
  onNavigate,
  onBrowseCategory,
}: {
  onNavigate: (route: PageRoute) => void
  onBrowseCategory: (categoryCode: string) => void
}) {
  const cards = [
    {
      icon: HardDrive,
      tag: 'RAM · SSD · HDD',
      title: 'Bộ nhớ & Lưu trữ tốc độ cao',
      desc: 'RAM DDR4/DDR5, ổ SSD NVMe/SATA và HDD dung lượng lớn — lọc nhanh theo dung lượng và giá.',
      action: () => onBrowseCategory('RAM'),
    },
    {
      icon: PlugZap,
      tag: 'PSU · Quạt tản nhiệt',
      title: 'Nguồn công suất thực & Tản nhiệt',
      desc: 'Bộ nguồn chuẩn ATX/SFX 80+ và quạt tản nhiệt ổn định cho máy trạm, PC gaming và văn phòng.',
      action: () => onBrowseCategory('PSU'),
    },
    {
      icon: Cpu,
      tag: 'Theo ngân sách VND',
      title: 'Gợi ý Build PC tự động',
      desc: 'Chọn nhu cầu (văn phòng, lập trình, gaming, đồ họa) & ngân sách để ghép bộ linh kiện còn hàng.',
      badge: 'Đề xuất AI',
      action: () => onNavigate('pc-build'),
    },
    {
      icon: Wrench,
      tag: '6 nhóm dịch vụ',
      title: 'Bảo trì, Sửa chữa & Thẩm định',
      desc: 'Đặt lịch vệ sinh tra keo, cài OS, cứu dữ liệu, thẩm định máy cũ và lắp đặt linh kiện.',
      badge: 'Minh bạch',
      action: () => onNavigate('repair'),
    },
  ]

  return (
    <section className="max-w-[1280px] mx-auto px-6 pt-12 pb-10 flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-on-surface">
            Danh mục linh kiện &amp; Dịch vụ kỹ thuật
          </h2>
          <p className="text-sm text-on-surface-variant max-w-prose">
            Đi thẳng tới nhóm phần cứng phổ biến hoặc mở nhanh công cụ Build PC và đặt lịch bảo trì.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('store')}
          className="inline-flex items-center gap-1.5 font-label text-sm font-semibold text-primary hover:underline"
        >
          <span>Xem toàn bộ cửa hàng</span>
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        {cards.map(c => {
          const Icon = c.icon
          return (
            <button
              key={c.title}
              type="button"
              onClick={c.action}
              className="group text-left h-full bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex flex-col justify-between gap-5 hover:border-primary hover:bg-surface-container-low/60 transition-all duration-150"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-surface-container-low text-primary group-hover:bg-primary group-hover:text-on-primary transition-colors duration-150">
                  <Icon size={19} aria-hidden="true" />
                </span>
                {c.badge ? (
                  <Badge variant="success">{c.badge}</Badge>
                ) : (
                  <span className="font-mono text-[11px] text-on-surface-variant">{c.tag}</span>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-title text-base font-semibold text-on-surface group-hover:text-primary transition-colors">
                    {c.title}
                  </h3>
                  <ArrowUpRight size={16} className="text-on-surface-variant group-hover:text-primary shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
                </div>
                <p className="text-sm leading-relaxed text-on-surface-variant">{c.desc}</p>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
