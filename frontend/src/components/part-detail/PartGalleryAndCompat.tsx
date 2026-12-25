import { ModelPicker } from '@/components/ui/ModelPicker'
import { useState } from 'react'
import { CheckCircle2, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react'
import type { DeviceModel, Product, ProductCompatibility } from '@/types/domain'
import { PartImage } from '@/components/ui/PartImage'

interface PartGalleryAndCompatProps {
  product: Product
  compatibility: ProductCompatibility[]
  models: DeviceModel[]
  loadingCompat: boolean
  onOpenAi: () => void
}

export function PartGalleryAndCompat({
  product,
  compatibility,
  models,
  loadingCompat,
  onOpenAi,
}: PartGalleryAndCompatProps) {
  const [checkModelId, setCheckModelId] = useState('')

  const matched = checkModelId
    ? compatibility.find(c => c.deviceModelId === checkModelId)
    : undefined

  return (
    <div className="lg:col-span-6 flex flex-col gap-4">
      {/* Main Product Showcase */}
      <div className="bg-white border border-outline-variant rounded-xl p-6 flex items-center justify-center min-h-[340px]">
        <PartImage
          imageUrl={product.imageUrl}
          categoryCode={product.categoryCode}
          alt={product.name}
          loading="eager"
          className="w-full max-h-80 object-contain rounded-sm"
        />
      </div>

      {product.categoryCode === 'SCREEN' && product.isDemo && (
        <p className="text-sm leading-relaxed text-on-surface-variant">
          Ảnh tham khảo. Hãy đối chiếu mã màn hình và đầu kết nối trước khi mua.
        </p>
      )}
      <div className="bg-inverse-surface text-inverse-on-surface rounded-xl p-6 flex flex-col gap-3 shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={20} className="text-secondary-container shrink-0" aria-hidden="true" />
            <span className="font-title text-base font-semibold">
              Kiểm tra tương thích model Laptop / PC
            </span>
          </div>
          {loadingCompat ? (
            <span className="px-2.5 py-0.5 rounded-full bg-outline/30 text-inverse-on-surface text-xs font-medium">
              Đang kiểm tra...
            </span>
          ) : compatibility.length > 0 ? (
            <span className="px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container text-xs font-semibold">
              {compatibility.length} model đã xác minh
            </span>
          ) : (
            <span className="px-2.5 py-0.5 rounded-full bg-tertiary-container text-on-tertiary-container text-xs font-semibold">
              Cần đối chiếu thông số
            </span>
          )}
        </div>

        {/* Interactive Check Dropdown */}
        {models.length > 0 && (
          <div className="flex flex-col gap-2">
            <ModelPicker models={models} value={checkModelId} onChange={setCheckModelId}
              label="Chọn model máy để kiểm tra tương thích" placeholder="Tìm model Laptop / PC của bạn"
              className="rounded-sm border border-outline bg-inverse-surface px-3 py-2 text-sm text-inverse-on-surface focus:border-secondary-container focus:outline-none"/>

            {checkModelId && (
              matched ? (
                <div className="flex items-start gap-2 rounded-sm bg-secondary/20 border border-secondary-container/40 px-3 py-2 text-xs text-secondary-container">
                  <CheckCircle2 size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Khớp xác minh cho <strong>{matched.brand} {matched.model}</strong>.
                    {matched.requirements ? ` Lưu ý: ${matched.requirements}` : ''}
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-sm bg-tertiary/20 border border-tertiary-container/40 px-3 py-2 text-xs text-tertiary-container">
                  <ShieldAlert size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Chưa có xác minh trực tiếp cho model này trên hệ thống. Đối chiếu thông số kỹ thuật hoặc hỏi trợ lý AI trước khi đặt.
                  </span>
                </div>
              )
            )}
          </div>
        )}

        {/* Verified Compatible Models List */}
        {compatibility.length > 0 ? (
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs opacity-75">Danh sách model đã xác minh tương thích:</span>
            <div className="flex flex-wrap gap-1.5">
              {compatibility.map(c => (
                <span
                  key={c.deviceModelId}
                  title={c.requirements ?? undefined}
                  className="font-mono text-xs px-2.5 py-1 rounded-sm bg-white/10 text-inverse-on-surface border border-white/15"
                >
                  {c.brand} {c.model}
                </span>
              ))}
            </div>
          </div>
        ) : !loadingCompat ? (
          <p className="text-sm opacity-85">
            Chưa có bản ghi model xác minh riêng cho SKU này. Kiểm tra bảng thông số kỹ thuật bên phải hoặc dùng công cụ AI để kiểm tra chuẩn chân cắm / kích thước.
          </p>
        ) : null}

        <div className="pt-1">
          <button
            type="button"
            onClick={onOpenAi}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-secondary-container hover:underline cursor-pointer"
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Hỏi AI xác minh tương thích với máy của bạn</span>
          </button>
        </div>
      </div>
    </div>
  )
}
