import { Cpu, LayoutDashboard, ShoppingBag, UserRound, Wrench } from 'lucide-react'
import type { PageRoute } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const NAV_ITEMS: { id: PageRoute; label: string }[] = [
  { id: 'home', label: 'Trang chủ' },
  { id: 'store', label: 'Cửa hàng linh kiện' },
  { id: 'ai', label: 'Chẩn đoán AI' },
  { id: 'pc-build', label: 'Build PC' },
  { id: 'tracking', label: 'Theo dõi đơn' },
]

export function Header({
  route,
  onNavigate,
  shop,
}: {
  route: PageRoute
  onNavigate: (next: PageRoute) => void
  shop: ShopController
}) {
  const cartCount = shop.cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0
  const canOperate = Boolean(
    shop.profile &&
      (shop.profile.stores?.length ||
        shop.profile.roles?.some(role => ['admin', 'technician'].includes(role))),
  )
  const isActive = (id: PageRoute) =>
    route === id || (id === 'store' && route === 'part-detail')

  return (
    <header className="sticky top-0 z-30 bg-surface-container-lowest/95 backdrop-blur-sm border-b border-outline-variant">
      <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-7 lg:gap-9 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex items-center gap-2.5 text-on-surface shrink-0 rounded-lg"
          >
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-primary text-on-primary">
              <Cpu size={19} aria-hidden="true" />
            </span>
            <span className="font-headline text-xl font-bold tracking-[-0.02em] text-on-surface">
              RepairTech <span className="text-primary">AI</span>
            </span>
          </button>

          <nav aria-label="Điều hướng chính" className="hidden md:flex items-center gap-5 lg:gap-6">
            {NAV_ITEMS.map(item => (
              <button
                key={item.id}
                type="button"
                aria-current={isActive(item.id) ? 'page' : undefined}
                onClick={() => onNavigate(item.id)}
                className={cn(
                  'font-label text-sm font-semibold py-5 border-b-2 transition-colors duration-150 whitespace-nowrap',
                  isActive(item.id)
                    ? 'text-primary border-primary'
                    : 'text-on-surface-variant border-transparent hover:text-on-surface',
                )}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {canOperate && (
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className={cn(
                'inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border text-sm font-semibold transition-colors',
                route === 'dashboard'
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-outline-variant bg-surface-container-lowest text-primary hover:border-primary hover:bg-surface-container-low',
              )}
            >
              <LayoutDashboard size={15} aria-hidden="true" />
              <span className="hidden lg:inline">Điều hành</span>
            </button>
          )}
          <button
            type="button"
            disabled={!shop.ready}
            onClick={() => shop.open(shop.profile ? 'account' : 'login')}
            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-sm font-medium text-on-surface hover:border-primary hover:bg-surface-container-low transition-colors"
          >
            <UserRound size={16} aria-hidden="true" />
            <span className="hidden sm:inline max-w-28 truncate">{shop.profile?.fullName ?? 'Đăng nhập'}</span>
          </button>

          <button
            type="button"
            disabled={!shop.ready}
            onClick={() => onNavigate('cart')}
            aria-label={`Giỏ hàng có ${cartCount} linh kiện`}
            className={cn(
              'relative inline-flex items-center justify-center w-10 h-10 rounded-lg border transition-colors',
              route === 'cart'
                ? 'bg-surface-container-low border-primary text-primary'
                : 'bg-surface-container-lowest border-outline-variant text-on-surface hover:border-primary hover:bg-surface-container-low',
            )}
          >
            <ShoppingBag size={18} aria-hidden="true" />
            {cartCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1 rounded-full bg-primary text-on-primary font-label text-[11px] font-semibold tabular-nums">
                {cartCount}
              </span>
            )}
          </button>

          <Button
            size="default"
            variant={route === 'repair' ? 'secondary' : 'default'}
            onClick={() => onNavigate('repair')}
            className="hidden sm:inline-flex"
          >
            <Wrench size={15} aria-hidden="true" />
            <span>Đặt lịch bảo trì</span>
          </Button>
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav aria-label="Điều hướng di động" className="md:hidden flex items-center gap-1.5 overflow-x-auto px-4 py-2 border-t border-outline-variant bg-surface">
        {[...NAV_ITEMS, { id: 'repair' as PageRoute, label: 'Đặt lịch bảo trì' }].map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            className={cn(
              'px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors',
              isActive(item.id)
                ? 'bg-primary text-on-primary'
                : 'bg-surface-container-lowest text-on-surface-variant border border-outline-variant',
            )}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </header>
  )
}
