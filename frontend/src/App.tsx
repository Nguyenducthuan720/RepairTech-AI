import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { DiagnosticDraft, PageRoute, Product } from '@/types/domain'
import type { TrackingTab } from '@/components/tracking/TrackingTimelineCard'
import { catalogApi } from '@/lib/shop-api'
import { ADMIN_PATH, fromLocation, toPath, type Place } from '@/lib/routes'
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
import { AiDiagnosticPage } from '@/pages/AiDiagnosticPage'
import { PcBuildPage } from '@/pages/PcBuildPage'
import { BuildTabs, UPGRADE_TAB, UpgradeAdvisor } from '@/pages/UpgradeAdvisor'
import { RepairBookingPage } from '@/pages/RepairBookingPage'
import { LookupPage } from '@/pages/LookupPage'
import { FavoritesProvider } from '@/hooks/useFavorites'
import { PaymentResultPage } from '@/pages/PaymentResultPage'
import { OrderTrackingPage } from '@/pages/OrderTrackingPage'
import { AccountPage } from '@/pages/AccountPage'
import { DashboardPage } from '@/pages/DashboardPage'

const AdminPortal = lazy(() =>
  import('@/pages/admin/AdminPortal').then(m => ({ default: m.AdminPortal })),
)

export function App() {
  const [place, setPlace] = useState<Place>(fromLocation)
  const { route } = place
  const shop = useShop()
  const catalog = useCatalogBootstrap()
  const [selectedProduct, setSelectedProduct] = useState<Product>()
  const [missing, setMissing] = useState(false)
  const [fromDiagnosis, setFromDiagnosis] = useState(false)
  const [aiDraft, setAiDraft] = useState<DiagnosticDraft | null>(null)
  const [buildPreset, setBuildPreset] = useState<{ purpose: string; budget: number }>()
  const [visit, setVisit] = useState(0)

  const leave = (next: PageRoute) => {
    shop.dismissToast()
    if (next !== 'part-detail' && next !== 'ai') setFromDiagnosis(false)
    if (next !== 'ai') setAiDraft(null)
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
  const browseCategory = (category: string) => go({ route: 'store', category })
  const rememberStore = useCallback((category: string, query: string) => {
    const next: Place = { route: 'store', category, query }
    window.history.replaceState(null, '', toPath(next))
    setPlace(next)
  }, [])

  const isAdminSession = Boolean(shop.profile?.roles?.includes('admin'))

  // Do not flash the storefront while an administrator's session is being restored.
  if (!shop.ready && window.location.pathname === ADMIN_PATH) {
    return <p role="status" className="min-h-screen grid place-items-center text-on-surface-variant">Đang tải trang quản trị…</p>
  }

  if (isAdminSession && shop.profile) {
    return (
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-surface text-sm text-on-surface-variant">Đang tải trung tâm quản trị…</div>}>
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

  return (
    <FavoritesProvider shop={shop}>
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Header route={route} query={place.query ?? ''} onNavigate={navigate} shop={shop}
        onSearch={query => go({ route: 'store', query })} onSelectProduct={openProductDetail} />

      <main className="flex-1">
        {route === 'dashboard' && shop.profile && (
          <DashboardPage
            key={shop.profile.id}
            profile={shop.profile}
            onExitToStore={() => navigate('home')}
          />
        )}
        {route === 'dashboard' && !shop.profile && <AccountPage shop={shop} onTab={() => {}} onNavigate={navigate} />}

        {route === 'home' && (
          <HomePage
            categories={catalog.categories}
            featured={catalog.featured}
            totalProducts={catalog.totalProducts}
            onNavigate={navigate}
            onSelectProduct={openProductDetail}
            onQuickAdd={p => shop.add({ id: p.id, price: p.price })}
            onBrowseCategory={browseCategory}
            onBuild={(purpose, budget) => { go({ route: 'pc-build' }); setBuildPreset({ purpose, budget }) }}
            onAsk={draft => { go({ route: 'ai' }); setAiDraft(draft) }}
          />
        )}

        {route === 'account' && <AccountPage shop={shop} tab={place.tab} onTab={tab => navigate('account', tab)} onNavigate={navigate} onSelectProduct={openProductDetail} />}

        {route === 'store' && (
          <PartsStorePage
            key={visit}
            models={catalog.models}
            categories={catalog.categories}
            totalCatalogProducts={catalog.totalProducts}
            initialCategory={place.category}
            initialQuery={place.query}
            onPlace={rememberStore}
            revision={catalog.revision}
            onSelectProduct={openProductDetail}
            onQuickAdd={p => shop.add({ id: p.id, price: p.price })}
            onOpenAi={question => { go({ route: 'ai' }); if (question) setAiDraft({ deviceType: 'laptop', model: '', symptom: question }) }}
          />
        )}

        {route === 'part-detail' && selectedProduct?.id !== place.productId && <div className="shop-page text-center py-20" role="status">
          {missing ? <><h1 className="shop-title">Không tìm thấy linh kiện</h1>
            <button type="button" className="mt-4 py-2 font-semibold text-primary hover:underline" onClick={() => navigate('store')}>Xem linh kiện khác</button></> : 'Đang tải linh kiện…'}
        </div>}
        {route === 'part-detail' && selectedProduct && selectedProduct.id === place.productId && (
          <>
          {fromDiagnosis && <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-5">
            <button type="button" onClick={() => navigate('ai')} className="py-2 text-primary font-semibold hover:underline">
              ← Quay lại kết quả chẩn đoán
            </button>
          </div>}
          <PartDetailPage
            product={selectedProduct}
            models={catalog.models}
            ready={shop.ready && !shop.busy}
            shop={shop}
            onNavigate={navigate}
            onAddToCart={p => shop.add({ id: p.id, price: p.price })}
          />
          </>
        )}

        {route === 'cart' && <CartCheckoutPage key={shop.profile?.id} shop={shop} onNavigate={navigate} onTrack={id => navigate('tracking', 'orders', id)} />}

        {(route === 'ai' || (route === 'part-detail' && fromDiagnosis)) && (
          <div hidden={route !== 'ai'}>
          <AiDiagnosticPage
            models={catalog.models}
            shop={shop}
            initialDraft={aiDraft}
            onBookedRepair={() => navigate('tracking', 'repairs')}
            onOpenRepair={() => navigate('repair')}
            onOpenStore={browseCategory}
            onOpenProduct={p => { setFromDiagnosis(true); openProductDetail(p) }}
          />
          </div>
        )}

        {route === 'pc-build' && (place.tab === UPGRADE_TAB
          ? <UpgradeAdvisor models={catalog.models} tabs={<BuildTabs upgrade onChange={tab => navigate('pc-build', tab)} />}
            onSelectProduct={openProductDetail} onNavigateRepair={() => navigate('repair')} />
          : <PcBuildPage key={visit} shop={shop} preset={buildPreset} onOpenCart={() => navigate('cart')}
            tabs={<BuildTabs onChange={tab => navigate('pc-build', tab)} />} />)}

        {route === 'lookup' && <LookupPage />}

        {route === 'payment-result' && <PaymentResultPage shop={shop} onNavigate={navigate} />}

        {route === 'repair' && <RepairBookingPage models={catalog.models} shop={shop} />}

        {route === 'tracking' && <OrderTrackingPage key={shop.profile?.id + '-' + visit} shop={shop} onNavigate={navigate}
          initialTab={(place.tab as TrackingTab | undefined) ?? 'orders'} initialOrderId={place.orderId} />}
      </main>

      <Footer onNavigate={navigate} />

      <ShopDialog shop={shop} />

      {shop.toast && (
        <CartToast
          message={shop.toast}
          onOpenCart={() => navigate('cart')}
          onDismiss={shop.dismissToast}
        />
      )}
    </div>
    </FavoritesProvider>
  )
}
