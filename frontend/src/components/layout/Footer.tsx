import type { PageRoute } from '@/types/domain'

export function Footer({ onNavigate }: { onNavigate: (next: PageRoute) => void }) {
  return (
    <footer className="bg-surface-container-lowest border-t border-outline-variant mt-auto">
      <div className="max-w-[1280px] mx-auto px-6 py-8 grid grid-cols-1 md:grid-cols-4 gap-6">
        <div className="flex flex-col gap-2">
          <span className="font-headline text-base font-bold text-on-surface">RepairTech AI</span>
          <p className="text-sm text-on-surface-variant">
            Nền tảng linh kiện chính hãng và dịch vụ sửa chữa laptop, máy tính PC tích hợp trợ lý AI kỹ thuật.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Nền tảng</span>
          <button type="button" onClick={() => onNavigate('ai')} className="text-left text-sm text-on-surface-variant hover:text-primary">
            Chẩn đoán lỗi AI (văn bản)
          </button>
          <button type="button" onClick={() => onNavigate('store')} className="text-left text-sm text-on-surface-variant hover:text-primary">
            Kho linh kiện tương thích
          </button>
          <button type="button" onClick={() => onNavigate('pc-build')} className="text-left text-sm text-on-surface-variant hover:text-primary">
            Gợi ý Build PC theo ngân sách
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Dịch vụ kỹ thuật</span>
          <button type="button" onClick={() => onNavigate('repair')} className="text-left text-sm text-on-surface-variant hover:text-primary cursor-pointer">
            Đặt lịch sửa chữa &amp; bảo dưỡng
          </button>
          <button type="button" onClick={() => onNavigate('tracking')} className="text-left text-sm text-on-surface-variant hover:text-primary cursor-pointer">
            Theo dõi đơn &amp; bảo hành điện tử
          </button>
          <button type="button" onClick={() => onNavigate('cart')} className="text-left text-sm text-on-surface-variant hover:text-primary cursor-pointer">
            Giỏ hàng &amp; cổng thanh toán
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Quy tắc minh bạch</span>
          <span className="font-mono text-xs text-on-surface">Tiền tệ: VND · Múi giờ: Asia/Ho_Chi_Minh</span>
          <span className="text-sm text-on-surface-variant">
            AI chỉ tư vấn sơ bộ có nguồn, không tự bịa SKU/giá; kỹ thuật viên xác nhận báo giá chính thức sau kiểm tra trực tiếp.
          </span>
        </div>
      </div>
    </footer>
  )
}
