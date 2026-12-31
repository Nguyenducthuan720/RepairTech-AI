import { CalendarCheck, ChevronRight, ShoppingBag, Store, Wrench } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { AiMessageResponse, Product } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { PartImage } from '@/components/ui/PartImage'

interface PartsAndCostPanelProps {
  latestResponse: AiMessageResponse | null
  city: string
  busy: boolean
  onAddRecToCart: (analysisId: string, recId: string) => void
  onCreateRepairRequest: (analysisId: string) => void
  onOpenRepairPage: () => void
  onOpenStorePage: () => void
  onOpenProduct: (product: Product) => void
}

export function PartsAndCostPanel({
  latestResponse,
  city,
  busy,
  onAddRecToCart,
  onCreateRepairRequest,
  onOpenRepairPage,
  onOpenStorePage,
  onOpenProduct,
}: PartsAndCostPanelProps) {
  const recs = latestResponse?.safetyWarning ? [] : latestResponse?.recommendations ?? []
  const shopping = latestResponse?.intent === 'shopping' && !latestResponse.safetyWarning
  const references = shopping ? (latestResponse.products ?? []).map(p => ({
    ...p, modelMatch: Boolean(latestResponse.deviceModelId), estimateMin: null, estimateMax: null,
  })) : latestResponse?.safetyWarning ? [] : latestResponse?.referenceParts ?? []
  const showScreens = references.some(p => p.categoryCode === 'SCREEN')
  const isLaptop = latestResponse?.referenceDevice === 'laptop'
  const partRecs = recs.filter(r => r.product !== null)
  const primaryRec = partRecs.find(r => r.totalEstimateMin != null) ?? partRecs[0]
    ?? recs.find(r => r.laborEstimateMin != null) ?? null

  const partCostLabel = primaryRec?.unitPrice != null ? money(primaryRec.unitPrice) : 'Cần báo giá'
  const laborRangeLabel =
    primaryRec?.laborEstimateMin != null && primaryRec?.laborEstimateMax != null
      ? primaryRec.laborEstimateMin === primaryRec.laborEstimateMax
        ? money(primaryRec.laborEstimateMin)
        : `${money(primaryRec.laborEstimateMin)} – ${money(primaryRec.laborEstimateMax)}`
      : 'Theo kiểm tra thực tế'

  const totalRangeLabel =
    primaryRec?.totalEstimateMin != null && primaryRec?.totalEstimateMax != null
      ? primaryRec.totalEstimateMin === primaryRec.totalEstimateMax
        ? money(primaryRec.totalEstimateMin)
        : `${money(primaryRec.totalEstimateMin)} – ${money(primaryRec.totalEstimateMax)}`
      : 'Chưa đủ dữ liệu'

  return (
    <article className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-headline text-xl font-semibold text-on-surface">
          {shopping ? 'Kết quả tìm linh kiện' : 'Linh kiện và chi phí'}
        </h2>
        <button
          type="button"
          onClick={onOpenStorePage}
          className="inline-flex items-center gap-1 min-h-10 text-xs font-semibold text-primary hover:underline cursor-pointer"
        >
          <Store size={14} aria-hidden="true" /> Xem kho linh kiện
        </button>
      </div>

      {!!latestResponse?.inspectionItems?.length && <div>
        <h3 className="font-semibold mb-2">Thiết bị và công cụ cần kiểm tra</h3>
        <ul className="list-disc pl-5 space-y-1 text-sm">
          {latestResponse.inspectionItems.map(item => <li key={item}>{item}</li>)}
        </ul>
      </div>}
      {references.length > 0 && <section className="border-t border-outline-variant pt-4">
        <h3 className="font-semibold text-lg">
          {shopping ? 'Sản phẩm còn hàng' : showScreens ? (isLaptop ? 'Màn hình laptop' : 'Màn hình rời cho PC') : 'Linh kiện tham khảo'}
        </h3>
        <p className="text-sm text-on-surface-variant mt-1 mb-3 leading-relaxed">
          {shopping ? latestResponse.disclaimer : showScreens
            ? isLaptop
              ? 'Đối chiếu mã tấm nền, kích thước, độ phân giải và đầu cáp. Lỗi hiển thị chưa đủ để kết luận cần thay màn hình.'
              : 'Thử lại dây và cổng xuất hình trước khi đổi màn hình. Kiểm tra cổng trên máy có khớp với màn hình rời.'
            : 'Các mẫu này cần đối chiếu thông số với máy trước khi mua.'}
        </p>
        <div className="divide-y divide-outline-variant border-y border-outline-variant">
          {references.map(p => <div key={p.id} className="py-4">
            <button type="button" className="flex gap-3 w-full text-left items-start group rounded-md focus-visible:outline-primary"
              aria-label={`Xem chi tiết ${p.name}`} onClick={() => onOpenProduct(p)}>
              <PartImage {...p} alt="" className="w-[76px] sm:w-24 lg:w-20 aspect-[4/3] object-contain shrink-0 rounded-md" />
              <span className="min-w-0 flex-1">
                <span className="block leading-snug font-semibold break-words group-hover:text-primary">{p.name}</span>
                <span className="block text-sm text-on-surface-variant mt-1 break-words">{p.sku} · Còn {p.available}</span>
                <span className="block mt-1 text-lg text-primary font-bold tabular-nums">{money(p.price)}</span>
                <span className="block text-sm text-on-surface-variant break-words">{p.seller}{p.isDemo && ' · Giá và tồn kho demo'}</span>
              </span>
              <ChevronRight size={18} className="shrink-0 self-center text-primary" aria-hidden="true"/>
            </button>
            {p.estimateMin != null && p.estimateMax != null && (
              <div className="mt-3 bg-surface-container-low rounded-md px-3 py-2 text-sm">
                <span className="block text-on-surface-variant">Dự kiến nếu thay, gồm công và phí kiểm tra</span>
                <strong className="block text-base tabular-nums">{money(p.estimateMin)}{p.estimateMin !== p.estimateMax && ` – ${money(p.estimateMax)}`}</strong>
              </div>
            )}
          </div>)}
        </div>
        <p className="mt-3 text-sm text-on-surface-variant">
          {shopping && latestResponse.deviceModel ? `Đã xác minh tương thích với ${latestResponse.deviceModel}.`
            : references.some(p => p.modelMatch) ? 'Đã khớp dòng máy, cần xác nhận phiên bản.' : 'Chưa xác minh tương thích với máy của bạn.'}
        </p>
      </section>}
      {shopping ? (references.length === 0 && <p className="text-sm leading-relaxed">{latestResponse.summary}</p>)
        : !latestResponse || recs.length === 0 ? (
        <div className="p-4 rounded-sm bg-surface border border-outline-variant text-sm text-on-surface-variant">
          {latestResponse?.safetyWarning ? 'Hãy ưu tiên cảnh báo an toàn trước khi tiến hành kiểm tra.' : 'Khi có đủ thông tin, hệ thống sẽ liệt kê những bộ phận cần kiểm tra và chi phí nếu đã có báo giá.'}
        </div>
      ) : (
        <>
          {/* Recommended Parts Rows from Live DB */}
          {partRecs.length > 0 ? (
            <div className="flex flex-col gap-3">
              {partRecs.map(rec => {
                const prod = rec.product!
                const canAdd =
                  Boolean(latestResponse.analysisId) &&
                  rec.compatibilityStatus === 'verified' &&
                  (rec.availableStock ?? 0) > 0 &&
                  rec.unitPrice !== null

                return (
                  <div
                    key={rec.id}
                    className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-sm bg-surface border border-outline-variant"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <PartImage
                        imageUrl={prod.imageUrl}
                        categoryCode={rec.categoryCode}
                        alt={prod.name}
                        className="w-16 h-16 object-contain rounded-sm bg-surface-container-lowest border border-outline-variant p-1.5 shrink-0"
                      />
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="text-sm font-semibold text-on-surface break-words">{prod.name}</span>
                        <span className="font-mono text-xs text-on-surface-variant">
                          SKU: {prod.sku} · Sẵn {rec.availableStock ?? 0} · BH {prod.warrantyMonths} tháng
                        </span>
                        {rec.priceNote && <span className="text-xs text-tertiary">{rec.priceNote}</span>}
                        {rec.compatibilityNote && <span className="text-sm">{rec.compatibilityNote}</span>}
                        {rec.compatibilitySource?.startsWith('https://www.kingston.com/') &&
                          <a className="text-sm text-primary underline" href={rec.compatibilitySource}
                            target="_blank" rel="noopener noreferrer">Đối chiếu với Kingston</a>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-headline text-base font-bold text-primary tabular-nums">
                        {money(rec.unitPrice)}
                      </span>
                      {canAdd ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => onAddRecToCart(latestResponse.analysisId!, rec.id)}
                        >
                          <ShoppingBag size={14} aria-hidden="true" />
                          <span>Thêm vào giỏ</span>
                        </Button>
                      ) : (
                        <Button size="sm" variant="secondary" onClick={onOpenStorePage}>
                          <span>Tìm linh kiện</span>
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : references.length === 0 && (
            <div className="p-4 rounded-sm bg-surface border border-outline-variant text-sm text-on-surface-variant">
              {recs.some(r => r.faultCode === 'WIFI_CONNECTIVITY')
                ? 'Chưa cần mua card Wi-Fi. Hãy kiểm tra trình điều khiển và thử kết nối mạng khác trước.'
                : recs.some(r => r.categoryCode === 'SCREEN' || r.faultCode === 'DISPLAY_FAILURE')
                  ? isLaptop ? 'Chưa tìm được tấm nền khớp thông số. Hãy gửi mã máy, độ phân giải và mã màn hình nếu có.'
                    : 'Chưa có màn hình rời phù hợp trong kho. Hãy cho biết cổng xuất hình trên PC.'
                  : 'Chưa có mẫu phù hợp trong kho. Kỹ thuật viên có thể kiểm tra và báo giá.'}
            </div>
          )}

          {!primaryRec?.product && primaryRec?.laborEstimateMin != null && !references.some(p => p.estimateMin != null) &&
            <p className="text-sm">Công kỹ thuật tham khảo · <strong>{laborRangeLabel}</strong></p>}
          {primaryRec?.product && (
          <section className="flex flex-col gap-3">
          <h3 className="font-semibold">Ước tính cho {primaryRec.product?.sku ?? primaryRec.categoryName ?? 'phương án kiểm tra'}</h3>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
            <div className="p-4 rounded-sm bg-surface border border-outline-variant flex flex-col gap-1">
              <span className="text-xs font-medium text-on-surface-variant">Tự mua linh kiện</span>
              <span className="font-headline text-xl font-bold text-on-surface tabular-nums">
                {partCostLabel}
              </span>
              <span className="text-xs text-on-surface-variant">
                {primaryRec?.product ? `BH ${primaryRec.product.warrantyMonths} tháng theo SKU` : 'Chọn model để đối chiếu SKU'}
              </span>
            </div>

            <div className="p-4 rounded-sm bg-surface-container-low border border-primary flex flex-col gap-1">
              <span className="text-xs font-semibold text-primary">Tổng dự kiến</span>
              <span className="font-headline text-xl font-bold text-primary tabular-nums">
                {totalRangeLabel}
              </span>
              <span className="text-xs text-on-surface-variant">
                {primaryRec.totalEstimateMin == null ? 'Cần báo giá đủ linh kiện và tiền công'
                  : `Gồm linh kiện, tiền công và phí kiểm tra ${money(primaryRec.fees)}`}
              </span>
            </div>

            <div className="p-4 rounded-sm bg-surface border border-outline-variant flex flex-col gap-1">
              <span className="text-xs font-medium text-secondary">Công kỹ thuật tham khảo</span>
              <span className="font-headline text-xl font-bold text-secondary tabular-nums">
                {laborRangeLabel}
              </span>
              <span className="text-xs text-on-surface-variant">
                Giá chốt sau kiểm tra vật lý tại xưởng
              </span>
            </div>
          </div>

          </section>
          )}
          {recs.some(r => r.categoryCode) && (
            <section className="border-t border-outline-variant pt-4 space-y-3">
              <h3 className="font-semibold">Bảng công tại {latestResponse.serviceCity || 'tất cả khu vực'}</h3>
              {recs.filter((r, index) => r.categoryCode && recs.findIndex(x => x.categoryCode === r.categoryCode) === index)
                .map(r => <div key={r.id} className="text-sm space-y-2">
                  {r.serviceOptions?.length ? r.serviceOptions.map((s, i) => (
                    <div key={s.servicePriceId} className="border-l-2 border-primary pl-3 space-y-1">
                      <p className="font-semibold">{s.providerName}{s.isDemo && ' · Giá demo'}</p>
                      <p className="text-on-surface-variant">{s.serviceName} · {s.city}</p>
                      <p className="tabular-nums">Công {money(s.min)} – {money(s.max)} · Phí kiểm tra {money(s.fee)}</p>
                      {i === 0 && <p className="text-primary font-medium">Dùng cho ước tính {r.categoryName}</p>}
                    </div>
                  )) : r.laborEstimateMin == null && <p>{r.categoryName} cần cửa hàng báo giá công.</p>}
                </div>)}
              {latestResponse.serviceCity !== undefined && city.trim() !== latestResponse.serviceCity &&
                <p role="status" className="text-sm font-medium">Bạn vừa đổi khu vực. Hãy gửi lại câu hỏi để cập nhật bảng công.</p>}
            </section>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-outline-variant">

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" onClick={onOpenRepairPage}>
                <Wrench size={15} aria-hidden="true" />
                <span>Đặt lịch sửa</span>
              </Button>
              {latestResponse.analysisId && (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => onCreateRepairRequest(latestResponse.analysisId!)}
                >
                  <CalendarCheck size={16} aria-hidden="true" />
                  <span>Đặt lịch, gửi kèm mô tả này</span>
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </article>
  )
}
