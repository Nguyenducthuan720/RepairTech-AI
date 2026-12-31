import { CircuitBoard, LayoutDashboard, ShoppingBag, UserRound } from 'lucide-react'
import type { Category, PageRoute, Product } from '@/types/domain'
import type { Notice } from '@/lib/shop-api'
import type { ShopController } from '@/hooks/useShop'
import { CategoryMenu } from '@/components/layout/CategoryMenu'
import { SearchBox } from '@/components/layout/SearchBox'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { useCurrentInView } from '@/hooks/useCurrentInView'
import { worksAtShop } from '@/lib/shop-access'
import { cn } from '@/lib/utils'

const NAV_ITEMS: { id: PageRoute; label: string }[] = [
  { id: 'store', label: 'Linh kiện' },
  { id: 'repair', label: 'Sửa chữa' },
  { id: 'lookup', label: 'Tra cứu bảo hành' },
  { id: 'pc-build', label: 'Build PC' },
  { id: 'tracking', label: 'Đơn hàng' },
]

const action = 'relative inline-flex items-center justify-center gap-2 h-11 min-w-11 px-2.5 max-sm:min-w-10 max-sm:px-1.5 rounded-lg text-sm font-medium text-white hover:bg-white/10 transition-colors focus-visible:outline-tag'

export function Header({ route, query, onNavigate, onNotice, onSearch, onSelectProduct, onBrowse, categories, shop }: {
  categories: Category[]
  onBrowse: (code: string) => void
  route: PageRoute
  query: string
  onNavigate: (next: PageRoute, tab?: string) => void
  onNotice: (notice: Notice) => void
  onSearch: (text: string) => void
  onSelectProduct: (product: Product) => void
  shop: ShopController
}) {
  const cartCount = shop.cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0
  const canOperate = Boolean(shop.profile && worksAtShop(shop.profile))
  const isActive = (id: PageRoute) => route === id || (id === 'store' && route === 'part-detail')

  // On a phone the links do not fit, so keep the current one in view.
  const nav = useCurrentInView<HTMLElement>(route)

  return (
    <header className="relative md:sticky top-0 z-30 bg-board text-white">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-3 md:pb-0 flex flex-wrap md:flex-nowrap items-center gap-x-0 min-[360px]:gap-x-2 md:gap-x-4 lg:gap-x-8 gap-y-2.5">
        <button type="button" onClick={() => onNavigate('home')} className="flex items-center gap-2 sm:gap-2.5 shrink-0 rounded-lg py-1 focus-visible:outline-tag">
          <CircuitBoard size={28} className="text-tag" strokeWidth={1.75} aria-hidden="true" />
          <span className={cn('text-lg sm:text-xl font-extrabold tracking-tight', canOperate && 'max-[359px]:sr-only')}>RepairTech AI</span>
        </button>

        <SearchBox query={query} onSearch={onSearch} onSelectProduct={onSelectProduct}
          className="order-last md:order-none w-full md:flex-1" />

        <div className="ml-auto md:ml-0 flex items-center shrink-0">
          {canOperate && <button type="button" onClick={() => onNavigate('dashboard')} aria-label="Bảng điều hành"
            className={cn(action, route === 'dashboard' && 'text-tag')}>
            <LayoutDashboard size={20} aria-hidden="true" /><span className="hidden lg:inline">Điều hành</span>
          </button>}
          {shop.profile && <NotificationBell className={action} onSelect={onNotice} onOpenAll={() => onNavigate('account', 'thong-bao')} />}
          <button type="button" disabled={!shop.ready} onClick={() => shop.profile ? onNavigate('account') : shop.open('login')}
            aria-label={shop.profile ? 'Tài khoản ' + shop.profile.fullName : undefined}
            className={cn(action, route === 'account' && 'text-tag')}>
            <UserRound size={20} className={cn(!shop.profile && 'hidden sm:block')} aria-hidden="true" />
            <span className={cn('max-w-32 truncate', shop.profile && 'hidden lg:inline')}>{shop.profile?.fullName ?? 'Đăng nhập'}</span>
          </button>
          <button type="button" disabled={!shop.ready} onClick={() => onNavigate('cart')} aria-label={`Giỏ hàng có ${cartCount} linh kiện`}
            className={cn(action, route === 'cart' && 'text-tag')}>
            <ShoppingBag size={20} aria-hidden="true" />
            {cartCount > 0 && <span className="absolute top-0.5 right-0 grid place-items-center min-w-5 h-5 px-1 rounded-full bg-tag text-on-tag text-xs font-bold tabular-nums">{cartCount}</span>}
          </button>
        </div>
      </div>

      <div className="max-w-[1280px] mx-auto pl-4 sm:px-6 flex items-center gap-1 sm:gap-3">
        <CategoryMenu categories={categories} onBrowse={onBrowse} onAll={() => onNavigate('store')} />
        <nav ref={nav} aria-label="Điều hướng chính" className="min-w-0 flex-1 max-sm:pr-10 flex max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] overflow-x-auto [scrollbar-width:none]">
          {NAV_ITEMS.map(item => (
            <button key={item.id} type="button" aria-current={isActive(item.id) ? 'page' : undefined} onClick={() => onNavigate(item.id)}
              className="px-2.5 sm:px-3 py-3 text-sm font-medium whitespace-nowrap text-white/80 border-b-[3px] border-transparent hover:text-white aria-[current=page]:text-white aria-[current=page]:font-semibold aria-[current=page]:border-tag transition-colors focus-visible:outline-tag focus-visible:-outline-offset-2">
              {item.label}
            </button>
          ))}
      </nav>
      </div>
    </header>
  )
}
