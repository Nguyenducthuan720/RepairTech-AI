import type { Category, PageRoute } from '@/types/domain'
import { PartsBoard } from './PartsBoard'

/** Buying and repairing come first, then finding a warranty with the phone number. */
export function ShopHero({ categories, onNavigate, onBrowse, onLookup }: {
  categories: Category[]
  onNavigate: (route: PageRoute) => void
  onBrowse: (code: string) => void
  onLookup: (phone: string) => void
}) {
  return (
    <section className="bg-board text-white overflow-hidden">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-12 lg:pt-14 lg:pb-16 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-10 lg:gap-14 items-center">
        <div>
          <h1 className="text-[34px] sm:text-5xl lg:text-[54px] leading-[1.12] font-extrabold tracking-tight text-balance">
            Mua linh kiện, sửa laptop và PC
          </h1>
          <p className="mt-4 text-base sm:text-lg leading-relaxed text-white/80 max-w-[52ch]">
            Hàng còn trong kho, giá rõ ràng. Máy hỏng thì đặt lịch, chốt giá rồi mới sửa.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <button type="button" onClick={() => onNavigate('store')}
              className="h-12 px-6 rounded-xl bg-tag text-on-tag text-base font-bold hover:brightness-95 active:translate-y-px transition">Mua linh kiện</button>
            <button type="button" onClick={() => onNavigate('repair')}
              className="h-12 px-6 rounded-xl border border-white/60 text-base font-semibold hover:bg-white/10 transition-colors focus-visible:outline-tag">Đặt lịch sửa</button>
          </div>
          <form className="mt-8 border-t border-board-line pt-6" onSubmit={e => {
            e.preventDefault()
            onLookup(String(new FormData(e.currentTarget).get('phone')).trim())
          }}>
            <label htmlFor="hero-phone" className="font-semibold">Tra cứu bảo hành bằng số điện thoại</label>
            <div className="mt-2.5 flex gap-2 max-w-md">
              <input id="hero-phone" name="phone" type="tel" required autoComplete="tel" placeholder="0901 234 567" maxLength={16}
                pattern="\s*(0|\+84)[0-9 .\-]{9,14}\s*" title="Số điện thoại bắt đầu bằng 0 hoặc +84"
                className="min-w-0 flex-1 h-12 rounded-xl bg-white px-4 text-base text-on-surface placeholder:text-on-surface-variant focus:outline-3 focus:outline-tag" />
              <button className="h-12 px-5 rounded-xl border border-white/60 font-semibold hover:bg-white/10 transition-colors focus-visible:outline-tag">Tra cứu</button>
            </div>
          </form>
        </div>
        <PartsBoard categories={categories} onBrowse={onBrowse} />
      </div>
    </section>
  )
}
