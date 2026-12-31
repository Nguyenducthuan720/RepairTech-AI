import { useEffect, useState, type ReactNode } from 'react'
import { LogOut, Menu, RefreshCw, X, type LucideIcon } from 'lucide-react'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { Button } from '@/components/ui/button'
import type { Notice } from '@/lib/shop-api'
import { cn } from '@/lib/utils'

export type PortalNavItem<Id extends string> = { id: Id; label: string; icon: LucideIcon; badge?: number }
export type PortalNavGroup<Id extends string> = { heading: string; items: PortalNavItem<Id>[] }

/** The frame shared by the admin and staff portals: side menu, top bar and a drawer on phones. */
export function PortalShell<Id extends string>({
  brand, area, navLabel, groups, section, onSelect, onNotice, onRefresh, onSignOut, user, belowBrand, extraLink, children,
}: {
  brand: { icon: LucideIcon; title: string; subtitle: string; className: string; iconClassName: string }
  /** First part of the breadcrumb. */
  area: string
  navLabel: string
  groups: PortalNavGroup<Id>[]
  section: Id
  onSelect: (id: Id) => void
  onNotice: (notice: Notice) => void
  onRefresh: () => void
  onSignOut: () => void
  user: { name: string; detail: string }
  belowBrand?: ReactNode
  extraLink?: { label: string; icon: LucideIcon; onClick: () => void }
  children: ReactNode
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [section])
  useEffect(() => {
    if (!menuOpen) return
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [menuOpen])
  const current = groups.flatMap(g => g.items).find(i => i.id === section)
  const BrandIcon = brand.icon
  const ExtraIcon = extraLink?.icon

  const menu = (
    <div className="flex flex-col h-full">
      <div className={cn('h-16 px-4 border-b flex items-center justify-between gap-2 shrink-0', brand.className)}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={cn('grid place-items-center size-8 rounded-lg shrink-0', brand.iconClassName)}>
            <BrandIcon size={17} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold tracking-[-0.02em] truncate">{brand.title}</p>
            <p className="text-xs opacity-80 truncate">{brand.subtitle}</p>
          </div>
        </div>
        <button type="button" aria-label="Đóng thanh điều hướng" onClick={() => setMenuOpen(false)}
          className="lg:hidden grid size-11 place-items-center rounded-lg shrink-0">
          <X size={18} />
        </button>
      </div>

      {belowBrand}

      <nav aria-label={navLabel} className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {groups.map(group => (
          <div key={group.heading} className="space-y-1">
            <p className="px-2.5 text-xs font-semibold text-on-surface-variant">{group.heading}</p>
            {group.items.map(({ id, label, icon: Icon, badge }) => {
              const active = section === id
              return (
                <button key={id} type="button" aria-current={active ? 'page' : undefined}
                  onClick={() => { onSelect(id); setMenuOpen(false) }}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 px-2.5 min-h-11 rounded-lg text-sm font-medium transition-colors',
                    active ? 'bg-primary text-on-primary font-semibold' : 'text-on-surface hover:bg-surface-container',
                  )}>
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon size={16} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{label}</span>
                  </span>
                  {!!badge && (
                    <span className={cn(
                      'px-1.5 py-0.5 rounded-full text-xs font-semibold tabular-nums shrink-0',
                      active ? 'bg-white/20 text-on-primary' : 'bg-tertiary-container text-on-tertiary-container',
                    )}>{badge > 999 ? '999+' : badge}</span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-outline-variant space-y-2 shrink-0 bg-surface-container-low/60">
        <div className="px-2.5 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant">
          <p className="text-xs font-semibold text-on-surface truncate">{user.name}</p>
          <p className="text-xs text-on-surface-variant truncate">{user.detail}</p>
        </div>
        {extraLink && ExtraIcon && <Button variant="outline" className="h-11 w-full justify-start" onClick={extraLink.onClick}>
          <ExtraIcon size={14} /> {extraLink.label}
        </Button>}
        <Button variant="outline" className="h-11 w-full justify-start text-error border-error/30 hover:border-error hover:text-error" onClick={onSignOut}>
          <LogOut size={14} /> Đăng xuất
        </Button>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen flex bg-surface text-on-surface">
      <aside className="hidden lg:block w-64 shrink-0 bg-surface-container-low border-r border-outline-variant sticky top-0 h-screen">{menu}</aside>

      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-surface-container-low border-r border-outline-variant h-full">{menu}</aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-surface-container-lowest border-b border-outline-variant px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button type="button" aria-label={'Mở ' + navLabel.toLowerCase()} onClick={() => setMenuOpen(true)}
              className="lg:hidden inline-flex items-center justify-center size-11 shrink-0 rounded-lg border border-outline-variant text-on-surface hover:bg-surface-container-low">
              <Menu size={18} />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-on-surface-variant hidden sm:inline">{area}</span>
              <span className="text-outline hidden sm:inline">/</span>
              <span className="font-semibold text-on-surface truncate">{current?.label}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <NotificationBell onSelect={onNotice} className="relative inline-flex items-center justify-center size-11 rounded-lg border border-outline-variant text-on-surface hover:bg-surface-container-low" />
            <Button variant="outline" className="h-11" aria-label="Làm mới" onClick={onRefresh}>
              <RefreshCw size={14} /> <span className="hidden sm:inline">Làm mới</span>
            </Button>
          </div>
        </header>
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">{children}</main>
      </div>
    </div>
  )
}
