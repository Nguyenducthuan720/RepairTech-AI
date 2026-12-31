import { MessageCircle } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatDraft, PageRoute, Product } from '@/types/domain'
import type { TrackingTab } from '@/components/tracking/TrackingTimelineCard'
import { catalogApi } from '@/lib/shop-api'
import { ADMIN_PATH, fromLocation, toPath, type Place } from '@/lib/routes'
import { worksAtShop } from '@/lib/shop-access'
import { useShop } from '@/hooks/useShop'
import { useCatalogBootstrap } from '@/hooks/useCatalog'
import { Header } from '@/components/layout/Header'
import { Footer } from '@/components/layout/Footer'
import { ShopDialog } from '@/components/shop/ShopDialog'
import { CartToast } from '@/components/ui/Toast'
import { HomePage } from '@/pages/HomePage'
import { PartsStorePage } from '@/pages/PartsStorePage'
import { PartDetailPage } from '@/pages/PartDetailPage'
import { CartCheckoutPage } from '@/pages/CartCheckoutPage'
import { Assistant } from '@/components/ai/Assistant'
import { PcBuildPage } from '@/pages/PcBuildPage'
import { BuildTabs, UPGRADE_TAB, UpgradeAdvisor } from '@/pages/UpgradeAdvisor'
import { RepairBookingPage } from '@/pages/RepairBookingPage'
import { LookupPage } from '@/pages/LookupPage'
import { FavoritesProvider } from '@/hooks/useFavorites'
import { PaymentResultPage } from '@/pages/PaymentResultPage'
import { OrderTrackingPage } from '@/pages/OrderTrackingPage'
import { noticePlace } from '@/lib/notices'
import type { Notice } from '@/lib/shop-api'
import { AccountPage } from '@/pages/AccountPage'

const AdminPortal = lazy(() =>
  import('@/pages/admin/AdminPortal').then(m => ({ default: m.AdminPortal })),
)
const StaffPortal = lazy(() =>
  import('@/pages/staff/StaffPortal').then(m => ({ default: m.StaffPortal })),
)

const FullPageStatus = ({ children }: { children: string }) =>
  <p role="status" className="min-h-screen grid place-items-center text-on-surface-variant">{children}</p>

export function App() {
  const [place, setPlace] = useState<Place>(fromLocation)
  const { route } = place
  const shop = useShop()
  const catalog = useCatalogBootstrap()
  const [selectedProduct, setSelectedProduct] = useState<Product>()
  const [missing, setMissing] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatDraft, setChatDraft] = useState<ChatDraft>()
  const [chatUsed, setChatUsed] = useState(false)
  const [lookupPhone, setLookupPhone] = useState('')
  const launcher = useRef<HTMLButtonElement>(null)
  const [buildPreset, setBuildPreset] = useState<{ purpose: string; budget: number }>()
  const [visit, setVisit] = useState(0)

  const leave = (next: PageRoute) => {
    shop.dismissToast()
    if (next !== 'lookup') setLookupPhone('')
    // On a phone the assistant covers the page it just opened.
    if (next === 'ai' || window.innerWidth < 640) setChatOpen(false)
    if (next !== 'pc-build') setBuildPreset(undefined)
  }

  const go = (next: Place) => {
    leave(next.route)
    window.history.pushState(null, '', toPath(next))
    setPlace(next)
    setVisit(n => n + 1)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const navigate = (next: PageRoute, tab?: string, orderId?: string) => go({ route: next, tab, orderId })
  const openNotice = (notice: Notice) => go(noticePlace(notice, route === 'dashboard'))

  useEffect(() => {
    const onPop = () => {
      const next = fromLocation()
      leave(next.route)
      setPlace(next)
      setVisit(n => n + 1)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // A product page opened from its address has only the id.
  useEffect(() => {
    if (route !== 'part-detail' || !place.productId || selectedProduct?.id === place.productId) return
    let active = true
    setMissing(false)
    catalogApi.productDetail(place.productId)
      .then(p => { if (active) setSelectedProduct(p) })
      .catch(() => { if (active) setMissing(true) })
    return () => { active = false }
  }, [route, place.productId, selectedProduct?.id])

  const openProductDetail = (product: Product) => {
    setSelectedProduct(product)
    go({ route: 'part-detail', productId: product.id })
  }
  const openChat = (question?: string) => {
    if (question) setChatDraft({ text: question })
    setChatOpen(true)
  }
  const closeChat = () => {
    setChatOpen(false)
    requestAnimationFrame(() => launcher.current?.focus())
  }
  // Once opened, the conversation survives closing the panel and changing pages.
  useEffect(() => { if (chatOpen || route === 'ai') setChatUsed(true) }, [chatOpen, route])
  const browseCategory = (category: string, brand?: string) => go({ route: 'store', category, brand })
  const quickAdd = (p: Product) => shop.add({ id: p.id, price: p.price })
  const rememberStore = useCallback((category: string, query: string, brand: string) => {
    const next: Place = { route: 'store', category, query, brand }
    window.history.replaceState(null, '', toPath(next))
    setPlace(next)
  }, [])

  const isAdminSession = Boolean(shop.profile?.roles?.includes('admin'))

  // Shop people land on their working area (BR-073): after signing in on any page, and when a saved session opens the home page.
  const sessionSeen = useRef(false)
  useLayoutEffect(() => {
    if (!shop.ready) return
    const restored = !sessionSeen.current
    sessionSeen.current = true
    if (!shop.profile || isAdminSession || !worksAtShop(shop.profile)) return
    if (restored ? route !== 'home' : route === 'dashboard') return
    leave('dashboard')
    window.history.replaceState(null, '', toPath({ route: 'dashboard' }))
    setPlace({ route: 'dashboard' })
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [shop.ready, shop.profile?.id])

  // Do not flash the storefront while the session of someone at work is being restored.
  if (!shop.ready && (route === 'dashboard' || window.location.pathname === ADMIN_PATH)) {
    return <FullPageStatus>Đang tải trang điều hành…</FullPageStatus>
  }

  if (isAdminSession && shop.profile) {
    return (
      <Suspense fallback={<FullPageStatus>Đang tải trang quản trị…</FullPageStatus>}>
        <AdminPortal
          key={shop.profile.id}
          profile={shop.profile}
          onSignOut={() => {
            shop.signOut()
            navigate('home')
          }}
        />
      </Suspense>
    )
  }

  if (route === 'dashboard' && shop.profile && worksAtShop(shop.profile)) {
    return (
      <Suspense fallback={<FullPageStatus>Đang tải bảng điều hành…</FullPageStatus>}>
        <StaffPortal
          key={shop.profile.id}
          profile={shop.profile}
          tab={place.tab}
          onTab={tab => navigate('dashboard', tab)}
          onNotice={openNotice}
          onExit={() => navigate('home')}
          onSignOut={() => {
            shop.signOut()
            navigate('home')
          }}
        />
      </Suspense>
    )
  }

  return (
    <FavoritesProvider shop={shop}>
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Header route={route} query={place.query ?? ''} onNavigate={navigate} onNotice={openNotice} shop={shop}
        onSearch={query => go({ route: 'store', query })} onSelectProduct={openProductDetail}
        categories={catalog.categories} onBrowse={browseCategory} />

      <main className="flex-1">
        {route === 'dashboard' && !shop.profile && <AccountPage shop={shop} onTab={() => {}} onNotice={openNotice} onNavigate={navigate} />}
        {route === 'dashboard' && shop.profile && <div className="shop-page"><section className="shop-sheet py-14 text-center">
          <h1 className="shop-title">Bảng điều hành</h1>
          <p className="mt-3 mb-6 text-on-surface-variant">Trang này dành cho người của cửa hàng. Tài khoản của bạn chưa thuộc cửa hàng nào đã được duyệt.</p>
          <button type="button" className="py-2 font-semibold text-primary hover:underline" onClick={() => navigate('account', 'cua-hang')}>Đăng ký cửa hàng</button>
        </section></div>}

        {route === 'home' && (
          <HomePage
            categories={catalog.categories}
            revision={catalog.revision}
            onNavigate={navigate}
            onSelectProduct={openProductDetail}
            onQuickAdd={quickAdd}
            onBrowseCategory={browseCategory}
            onBuild={(purpose, budget) => { go({ route: 'pc-build' }); setBuildPreset({ purpose, budget }) }}
            onLookup={phone => { go({ route: 'lookup' }); setLookupPhone(phone) }}
          />
        )}

        {route === 'account' && <AccountPage shop={shop} tab={place.tab} onTab={tab => navigate('account', tab)} onNotice={openNotice} onNavigate={navigate} onSelectProduct={openProductDetail} />}

        {route === 'store' && (
          <PartsStorePage
            key={visit}
            models={catalog.models}
            categories={catalog.categories}
            totalCatalogProducts={catalog.totalProducts}
            initialCategory={place.category}
            initialQuery={place.query}
            initialBrand={place.brand}
            onHome={() => navigate('home')}
            onPlace={rememberStore}
            revision={catalog.revision}
            onSelectProduct={openProductDetail}
            onQuickAdd={quickAdd}
            onOpenAi={openChat}
          />
        )}

        {route === 'part-detail' && selectedProduct?.id !== place.productId && <div className="shop-page text-center py-20" role="status">
          {missing ? <><h1 className="shop-title">Không tìm thấy linh kiện</h1>
            <button type="button" className="mt-4 py-2 font-semibold text-primary hover:underline" onClick={() => navigate('store')}>Xem linh kiện khác</button></> : 'Đang tải linh kiện…'}
        </div>}
        {route === 'part-detail' && selectedProduct && selectedProduct.id === place.productId && (
          <PartDetailPage
            key={selectedProduct.id}
            product={selectedProduct}
            models={catalog.models}
            ready={shop.ready && !shop.busy}
            shop={shop}
            onNavigate={navigate}
            onAddToCart={(p, quantity, buyNow) => shop.add({ id: p.id, price: p.price, quantity, onAdded: buyNow ? () => navigate('cart') : undefined })}
            onQuickAdd={quickAdd}
            onSelectProduct={openProductDetail}
            onBrowse={browseCategory}
          />
        )}

        {route === 'cart' && <CartCheckoutPage key={shop.profile?.id} shop={shop} onNavigate={navigate} onTrack={id => navigate('tracking', 'orders', id)} />}

        {(chatUsed || chatOpen || route === 'ai') && <Assistant
          layout={route === 'ai' ? 'page' : chatOpen ? 'panel' : 'closed'}
          models={catalog.models}
          shop={shop}
          draft={chatDraft}
          onClose={closeChat}
          onNavigate={navigate}
          onOpenStore={browseCategory}
          onOpenProduct={openProductDetail}
        />}

        {route === 'pc-build' && (place.tab === UPGRADE_TAB
          ? <UpgradeAdvisor models={catalog.models} tabs={<BuildTabs upgrade onChange={tab => navigate('pc-build', tab)} />}
            onSelectProduct={openProductDetail} onNavigateRepair={() => navigate('repair')} />
          : <PcBuildPage key={visit} shop={shop} preset={buildPreset} onOpenCart={() => navigate('cart')}
            tabs={<BuildTabs onChange={tab => navigate('pc-build', tab)} />} />)}

        {route === 'lookup' && <LookupPage key={lookupPhone} initialPhone={lookupPhone} />}

        {route === 'payment-result' && <PaymentResultPage shop={shop} onNavigate={navigate} />}

        {route === 'repair' && <RepairBookingPage models={catalog.models} shop={shop} onLookup={query => { go({ route: 'lookup' }); setLookupPhone(query ?? '') }} />}

        {route === 'tracking' && <OrderTrackingPage key={shop.profile?.id + '-' + visit} shop={shop} onNavigate={navigate}
          initialTab={(place.tab as TrackingTab | undefined) ?? 'orders'} initialOrderId={place.orderId} />}
      </main>

      <Footer onNavigate={navigate} />

      {!chatOpen && route !== 'ai' && <button ref={launcher} type="button" onClick={() => openChat()} aria-label="Mở trợ lý hỏi đáp"
        className="fixed right-4 sm:right-5 bottom-4 sm:bottom-5 [body:has([data-bottom-bar])_&]:bottom-24 z-30 inline-flex items-center justify-center gap-2 h-14 min-w-14 sm:px-5 rounded-full bg-primary text-on-primary border-2 border-white font-semibold shadow-lg hover:bg-primary-container transition-colors">
        <MessageCircle size={24} aria-hidden="true" /><span className="hidden sm:inline">Hỏi trợ lý</span>
      </button>}

      <ShopDialog shop={shop} />

      {shop.toast && (
        <CartToast
          message={shop.toast.text}
          failed={shop.toast.failed}
          onOpenCart={() => navigate('cart')}
          onDismiss={shop.dismissToast}
        />
      )}
    </div>
    </FavoritesProvider>
  )
}
