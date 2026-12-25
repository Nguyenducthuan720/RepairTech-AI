import { CheckCircle2, FileText, QrCode } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function ServiceGuaranteeBanner({
  onBookRepair,
  onOpenAi,
}: {
  onBookRepair: () => void
  onOpenAi: () => void
}) {
  return (
    <section className="max-w-[1280px] mx-auto px-6 pb-14">
      <div className="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 p-7 sm:p-9 flex flex-col justify-center gap-4">
          <h2 className="font-headline text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-on-surface text-balance">
            Đặt lịch bảo trì, lắp đặt trọn gói hoặc thẩm định máy cũ
          </h2>
          <p className="text-sm sm:text-base leading-relaxed text-on-surface-variant max-w-prose">
            Mọi báo giá đều có phiên bản, thời hạn hiệu lực và hạng mục rõ ràng. Chi phí phát sinh chỉ được thực hiện sau khi khách hàng xác nhận duyệt trực tiếp trên hệ thống.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button onClick={onBookRepair}>Đặt lịch &amp; nhận báo giá</Button>
            <Button variant="secondary" onClick={onOpenAi}>Mở công cụ chẩn đoán AI</Button>
          </div>
        </div>

        <div className="lg:col-span-5 bg-inverse-surface text-inverse-on-surface p-7 sm:p-9 flex flex-col justify-center gap-5">
          <div className="flex items-start gap-3.5 pb-4 border-b border-white/10">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-primary text-on-primary shrink-0">
              <CheckCircle2 size={18} aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-0.5">
              <span className="font-title text-sm font-semibold">Chống trùng lịch &amp; bán vượt tồn kho</span>
              <span className="text-xs leading-relaxed text-inverse-on-surface/75">
                Giữ tồn kho và xác nhận lịch hẹn kỹ thuật viên tức thời, không lo trùng lịch.
              </span>
            </div>
          </div>

          <div className="flex items-start gap-3.5 pb-4 border-b border-white/10">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-primary text-on-primary shrink-0">
              <QrCode size={18} aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-0.5">
              <span className="font-title text-sm font-semibold">Xác minh tương thích theo Model</span>
              <span className="text-xs leading-relaxed text-inverse-on-surface/75">
                Chỉ gắn nhãn tương thích khi đã được kiểm duyệt nguồn kỹ thuật.
              </span>
            </div>
          </div>

          <div className="flex items-start gap-3.5">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-primary text-on-primary shrink-0">
              <FileText size={18} aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-0.5">
              <span className="font-title text-sm font-semibold">Bảo hành điện tử &amp; Nhật ký Audit</span>
              <span className="text-xs leading-relaxed text-inverse-on-surface/75">
                Tự cấp phiếu bảo hành sau khi hoàn tất giao dịch và lưu vết thay đổi minh bạch.
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
