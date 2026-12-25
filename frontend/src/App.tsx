import { lazy, Suspense, useState } from 'react'
import type { PageRoute, Product } from '@/types/domain'
import type { DiagnosticDraft } from '@/components/home/DiagnosticQuickForm'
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
import { RepairBookingPage } from '@/pages/RepairBookingPage'
import { OrderTrackingPage } from '@/pages/OrderTrackingPage'
import { DashboardPage } from '@/pages/DashboardPage'

const AdminPortal = lazy(() =>
  import('@/pages/admin/AdminPortal').then(m => ({ default: m.AdminPortal })),
)

export function App() {
  const [route, setRoute] = useState<PageRoute>('home')
  const shop = useShop()
  const catalog = useCatalogBootstrap()
  const [selectedProduct, setSelectedProduct] = useState<Product>()
  const [fromDiagnosis, setFromDiagnosis] = useState(false)
  const [storeCategory, setStoreCategory] = useState('')
  const [aiDraft, setAiDraft] = useState<DiagnosticDraft | null>(null)

  const [trackingTab, setTrackingTab] = useState<'orders' | 'repairs'>('orders')
  const [orderId, setOrderId] = useState<string>()
  const navigate = (next: PageRoute, tab: 'orders' | 'repairs' = 'orders', id?: string) => {
    if (next === 'tracking') {
      setTrackingTab(tab)
      setOrderId(id)
    }
    shop.dismissToast()
    if (next !== 'part-detail') setFromDiagnosis(false)
    if (next !== 'ai') setAiDraft(null)
    setRoute(next)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const openProductDetail = (product: Product) => {
    setSelectedProduct(product)
    navigate('part-detail')
  }

  const browseCategory = (categoryCode: string) => {
    setStoreCategory(categoryCode)
    navigate('store')
  }

  const startAiWithDraft = (draft: DiagnosticDraft) => {
    setAiDraft(draft)
    navigate('ai')
  }

  const isAdminSession = Boolean(shop.profile?.roles?.includes('admin'))

  if (isAdminSession && shop.profile) {
    return (
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-surface text-sm text-on-surface-variant">Đang tải trung tâm quản trị…</div>}>
        <AdminPortal
          key={shop.profile.id}
          profile={shop.profile}
          onSignOut={() => {
            shop.signOut()
            setRoute('home')
          }}
        />
      </Suspense>
    )
  }

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Header route={route} onNavigate={navigate} shop={shop} />

      <main className="flex-1">
        {route === 'dashboard' && shop.profile && (
          <DashboardPage
            key={shop.profile.id}
            profile={shop.profile}
            onExitToStore={() => navigate('home')}
          />
        )}
        {(route === 'home' || (route === 'dashboard' && !shop.profile)) && (
          <HomePage
            featured={catalog.featured}
            totalProducts={catalog.totalProducts}
            modelCount={catalog.models.length}
            onNavigate={navigate}
            onSelectProduct={openProductDetail}
            onQuickAdd={p => shop.add({ id: p.id, price: p.price })}
            onBrowseCategory={browseCategory}
            onStartAiWithDraft={startAiWithDraft}
          />
        )}

        {route === 'store' && (
          <PartsStorePage
            onHome={() => navigate('home')}
            models={catalog.models}
            categories={catalog.categories}
            totalCatalogProducts={catalog.totalProducts}
            initialCategory={storeCategory}
            revision={catalog.revision}
            onSelectProduct={openProductDetail}
            onQuickAdd={p => shop.add({ id: p.id, price: p.price })}
            onOpenAi={() => navigate('ai')}
          />
        )}

        {route === 'part-detail' && selectedProduct && (
          <>
          {fromDiagnosis && <div className="max-w-[1280px] mx-auto px-6 pt-5">
            <button type="button" onClick={() => navigate('ai')} className="text-primary font-semibold hover:underline">
              ← Quay lại kết quả chẩn đoán
            </button>
          </div>}
          <PartDetailPage
            product={selectedProduct}
            models={catalog.models}
            ready={shop.ready && !shop.busy}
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

        {route === 'pc-build' && <PcBuildPage shop={shop} onOpenCart={() => navigate('cart')} />}

        {route === 'repair' && <RepairBookingPage models={catalog.models} shop={shop} />}

        {route === 'tracking' && <OrderTrackingPage key={shop.profile?.id} shop={shop} onNavigate={navigate} initialTab={trackingTab} initialOrderId={orderId} />}
      </main>

      <Footer onNavigate={navigate} />

      <ShopDialog shop={shop} onNavigate={next => { shop.open(); navigate(next) }} />

      {shop.toast && (
        <CartToast
          message={shop.toast}
          onOpenCart={() => navigate('cart')}
          onDismiss={shop.dismissToast}
        />
      )}
    </div>
  )
}
