import type { PageRoute } from '@/types/domain'

const GROUPS: { title: string; links: [PageRoute, string, string?][] }[] = [
  { title: 'Mua linh kiện', links: [['store', 'Tất cả linh kiện'], ['pc-build', 'Build PC theo ngân sách'], ['cart', 'Giỏ hàng']] },
  { title: 'Sửa chữa', links: [['ai', 'Chẩn đoán AI'], ['repair', 'Đặt lịch sửa'], ['lookup', 'Tra cứu bảo hành, đơn hàng']] },
  { title: 'Tài khoản', links: [['tracking', 'Đơn hàng của tôi'], ['account', 'Sản phẩm yêu thích', 'yeu-thich'], ['account', 'Hồ sơ và địa chỉ'], ['account', 'Mở cửa hàng', 'cua-hang']] },
]

export function Footer({ onNavigate }: { onNavigate: (next: PageRoute, tab?: string) => void }) {
  return (
    <footer className="bg-board text-white mt-auto">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 grid grid-cols-2 md:grid-cols-[1.6fr_1fr_1fr_1fr] gap-x-6 gap-y-9">
        <div className="col-span-2 md:col-span-1 max-w-sm">
          <p className="text-lg font-extrabold">RepairTech AI</p>
          <p className="mt-3 text-sm leading-relaxed text-white/75">
            AI chỉ gợi ý hướng kiểm tra. Kỹ thuật viên xác nhận lỗi và báo giá chính thức sau khi xem máy.
          </p>
        </div>
        {GROUPS.map(group => <div key={group.title}>
          <p className="text-sm font-semibold">{group.title}</p>
          <ul className="mt-2">
            {group.links.map(([route, label, tab]) => <li key={label}>
              <button type="button" onClick={() => onNavigate(route, tab)} className="py-1.5 text-left text-sm text-white/75 hover:text-white hover:underline focus-visible:outline-tag">{label}</button>
            </li>)}
          </ul>
        </div>)}
      </div>
    </footer>
  )
}
