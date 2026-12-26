import { ArrowRight } from 'lucide-react'
import type { Category, PageRoute } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { PartImage } from '@/components/ui/PartImage'

const LAPTOP = ['SCREEN', 'LAPTOP_BATTERY', 'KEYBOARD', 'CHARGER']

export function LaptopParts({ categories, onBrowse }: { categories: Category[]; onBrowse: (code: string) => void }) {
  const items = LAPTOP.map(code => categories.find(c => c.code === code)).filter(c => c?.count) as Category[]
  if (!items.length) return null
  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-12">
      <h2 className="shop-heading">Thay thế cho laptop</h2>
      <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {items.map(c => <button key={c.code} type="button" onClick={() => onBrowse(c.code)}
          className="group flex flex-col sm:flex-row items-center gap-2 sm:gap-4 rounded-xl bg-white p-3 sm:p-4 text-center sm:text-left font-semibold hover:text-primary">
          <PartImage imageUrl={c.imageUrl} categoryCode={c.code} alt="" className="size-20 object-contain shrink-0" />{c.name}
        </button>)}
      </div>
    </section>
  )
}

const BUDGETS = [
  { purpose: 'office', label: 'Văn phòng, học tập', budget: 15_000_000 },
  { purpose: 'coding', label: 'Lập trình, máy ảo', budget: 25_000_000 },
  { purpose: 'gaming', label: 'Chơi game 1440p', budget: 40_000_000 },
] as const

export function BuildBand({ onBuild }: { onBuild: (purpose: string, budget: number) => void }) {
  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-14">
      <div className="rounded-2xl bg-white overflow-hidden grid lg:grid-cols-[1fr_1.15fr]">
        <div className="p-6 sm:p-9 flex flex-col justify-center">
          <h2 className="text-2xl sm:text-[32px] leading-tight font-bold tracking-tight">Có ngân sách, chưa có cấu hình?</h2>
          <p className="mt-3 leading-relaxed text-on-surface-variant max-w-[48ch]">
            Chọn mức gần nhất. Bạn nhận được tối đa ba bộ máy ráp vừa nhau, từ linh kiện còn hàng, rồi chỉnh tiếp theo ý mình.
          </p>
        </div>
        <ul className="divide-y divide-outline-variant border-t lg:border-t-0 lg:border-l border-outline-variant">
          {BUDGETS.map(b => <li key={b.purpose}>
            <button type="button" onClick={() => onBuild(b.purpose, b.budget)}
              className="group w-full flex items-center gap-4 px-6 sm:px-9 py-5 sm:py-6 text-left hover:bg-surface-container-low transition-colors">
              <span className="flex-1"><span className="block text-xl sm:text-2xl font-bold tabular-nums">{b.budget / 1e6} triệu</span>
                <span className="text-on-surface-variant">{b.label}</span></span>
              <ArrowRight size={22} className="text-primary motion-safe:transition-transform group-hover:translate-x-1" aria-hidden="true" />
            </button>
          </li>)}
        </ul>
      </div>
    </section>
  )
}

const STEPS = [
  ['Tả tình trạng máy', 'AI gợi ý nguyên nhân cần kiểm tra trước, kèm nguồn tài liệu.'],
  ['Nhận báo giá', 'Cửa hàng trong khu vực gửi giá công, linh kiện và thời hạn bảo hành.'],
  ['Kỹ thuật viên kiểm tra', 'Có phát sinh thì bạn duyệt trên web trước, thợ mới làm tiếp.'],
  ['Nghiệm thu', 'Bạn xác nhận máy chạy tốt, phiếu bảo hành điện tử được cấp.'],
]

export function RepairSteps({ onNavigate }: { onNavigate: (route: PageRoute) => void }) {
  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 py-14 sm:py-16">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="shop-heading">Sửa máy, bạn biết trước từng khoản tiền</h2>
        <Button className="h-12 px-5 text-base" onClick={() => onNavigate('repair')}>Đặt lịch sửa</Button>
      </div>
      <ol className="mt-8 grid sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-8">
        {STEPS.map(([title, detail], i) => <li key={title} className="border-t-[3px] border-primary pt-4">
          <h3 className="font-semibold text-lg"><span className="text-primary tabular-nums">{i + 1}.</span> {title}</h3>
          <p className="mt-2 text-[15px] leading-relaxed text-on-surface-variant">{detail}</p>
        </li>)}
      </ol>
    </section>
  )
}
