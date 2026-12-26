import { CalendarCheck, ChevronRight, ShoppingBag } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { AiMessageResponse, Product } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { PartImage } from '@/components/ui/PartImage'

const range = (min: number, max: number) => min === max ? money(min) : `${money(min)} – ${money(max)}`

/** Shown when the suggested checks did not fix the machine: a new part, or a repair booking. */
export function NextStepsPanel({ response, city, busy, onAddToCart, onRequestRepair, onOpenRepair, onOpenStore, onOpenProduct }: {
  response: AiMessageResponse
  city: string
  busy: boolean
  onAddToCart: (analysisId: string, recId: string) => void
  onRequestRepair: (analysisId: string) => void
  onOpenRepair: () => void
  onOpenStore: (category: string) => void
  onOpenProduct: (product: Product) => void
}) {
  const { analysisId } = response
  const parts = (response.recommendations ?? []).filter(r => r.categoryCode)
  const rates = parts.flatMap(r => r.serviceOptions ?? [])
  const fees = [...new Set(rates.map(r => r.fee))]

  return <>
    {parts.length > 0 && <section className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5">
      <h2 className="text-xl font-semibold">Cách 1. Thay linh kiện mới</h2>
      <p className="mt-1 text-on-surface-variant leading-relaxed">
        {parts.length > 1 ? 'Mỗi món là một khả năng riêng. Hãy xác định món hỏng trước khi mua.' : 'Đối chiếu đúng model máy trước khi mua.'}
      </p>
      {parts.map(rec => {
        const samples = (response.referenceParts ?? []).filter(p => p.categoryCode === rec.categoryCode).slice(0, 2)
        return <div key={rec.id} className="mt-4 pt-4 border-t border-outline-variant">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold">{rec.categoryName}</h3>
            <button type="button" className="min-h-11 text-primary text-sm font-semibold hover:underline" onClick={() => onOpenStore(rec.categoryCode!)}>Xem trong kho</button>
          </div>
          {rec.product ? <div className="flex flex-wrap items-center gap-3">
            <PartImage imageUrl={rec.product.imageUrl} categoryCode={rec.categoryCode} alt="" className="size-16 object-contain shrink-0" />
            <div className="min-w-0 flex-1 basis-40">
              <p className="font-medium break-words">{rec.product.name}</p>
              <p className="text-sm text-primary">Đã xác minh hợp với máy của bạn</p>
              <p className="font-bold tabular-nums">{money(rec.unitPrice)}</p>
              {rec.totalEstimateMin != null && rec.totalEstimateMax != null &&
                <p className="text-sm text-on-surface-variant">Gồm công thay: {range(rec.totalEstimateMin, rec.totalEstimateMax)}</p>}
            </div>
            {analysisId && (rec.availableStock ?? 0) > 0 && rec.unitPrice != null &&
              <Button variant="secondary" className="h-11" disabled={busy} onClick={() => onAddToCart(analysisId, rec.id)}><ShoppingBag size={16} aria-hidden="true" />Thêm vào giỏ</Button>}
          </div> : samples.length ? <>
            {samples.map(p => <button key={p.id} type="button" onClick={() => onOpenProduct(p)}
              className="w-full flex items-center gap-3 py-2 text-left group">
              <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt="" className="size-14 object-contain shrink-0" />
              <span className="min-w-0 flex-1"><span className="block font-medium break-words group-hover:text-primary">{p.name}</span>
                <span className="block font-bold tabular-nums">{money(p.price)}</span></span>
              <ChevronRight size={18} className="shrink-0 text-primary" aria-hidden="true" />
            </button>)}
            <p className="text-sm text-on-surface-variant">{samples.every(p => p.modelMatch) ? 'Đã khớp dòng máy, cần xác nhận phiên bản.' : 'Chưa xác minh hợp với máy của bạn.'}</p>
          </> : <p className="text-on-surface-variant">Kho chưa có mẫu phù hợp. Cửa hàng sẽ báo giá khi bạn đặt lịch.</p>}
        </div>
      })}
    </section>}

    <section className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5">
      <h2 className="text-xl font-semibold">{parts.length ? 'Cách 2. Đặt lịch sửa chữa' : 'Đặt lịch sửa chữa'}</h2>
      <p className="mt-1 text-on-surface-variant leading-relaxed">
        Kỹ thuật viên kiểm tra máy và báo giá. Bạn đồng ý giá rồi mới sửa.
        {analysisId && ' Nội dung bạn đã trao đổi sẽ được gửi kèm để không phải kể lại.'}
      </p>
      {rates.length > 0 && <p className="mt-3">Công thay tham khảo: <strong className="tabular-nums">
        {range(Math.min(...rates.map(r => r.min)), Math.max(...rates.map(r => r.max)))}</strong>
        {fees.length === 1 && fees[0] > 0 && <>, phí kiểm tra {money(fees[0])}</>}{rates.some(r => r.isDemo) && ' (giá demo)'}</p>}
      <Button className="mt-4 w-full h-12" disabled={busy} onClick={() => analysisId ? onRequestRepair(analysisId) : onOpenRepair()}>
        <CalendarCheck size={18} aria-hidden="true" />{analysisId ? `Gửi yêu cầu sửa tại ${city.trim() || 'khu vực của bạn'}` : 'Đặt lịch sửa chữa'}
      </Button>
      {analysisId && <Button variant="outline" className="mt-2 w-full h-11" disabled={busy} onClick={onOpenRepair}>Tự chọn ngày giờ</Button>}
    </section>
    <p className="text-sm text-on-surface-variant px-1">{response.disclaimer}</p>
  </>
}
