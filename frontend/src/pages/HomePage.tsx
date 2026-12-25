import type { PageRoute, Product } from '@/types/domain'
import type { DiagnosticDraft } from '@/components/home/DiagnosticQuickForm'
import { HeroDiagnosticSection } from '@/components/home/HeroDiagnosticSection'
import { TrustStrip } from '@/components/home/TrustStrip'
import { CategoryPathways } from '@/components/home/CategoryPathways'
import { FeaturedPartsSection } from '@/components/home/FeaturedPartsSection'
import { ServiceGuaranteeBanner } from '@/components/home/ServiceGuaranteeBanner'

export function HomePage({
  featured,
  totalProducts,
  modelCount,
  onNavigate,
  onSelectProduct,
  onQuickAdd,
  onBrowseCategory,
  onStartAiWithDraft,
}: {
  featured: Product[]
  totalProducts: number
  modelCount: number
  onNavigate: (route: PageRoute) => void
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onBrowseCategory: (categoryCode: string) => void
  onStartAiWithDraft: (draft: DiagnosticDraft) => void
}) {
  return (
    <>
      <HeroDiagnosticSection
        onStartAiWithDraft={onStartAiWithDraft}
        onBrowseCategory={onBrowseCategory}
        onOpenPcBuild={() => onNavigate('pc-build')}
        onBookRepair={() => onNavigate('repair')}
      />
      <TrustStrip totalProducts={totalProducts} modelCount={modelCount} />
      <CategoryPathways onNavigate={onNavigate} onBrowseCategory={onBrowseCategory} />
      <FeaturedPartsSection
        products={featured}
        onSelectProduct={onSelectProduct}
        onQuickAdd={onQuickAdd}
        onViewAll={() => onNavigate('store')}
      />
      <ServiceGuaranteeBanner
        onBookRepair={() => onNavigate('repair')}
        onOpenAi={() => onNavigate('ai')}
      />
    </>
  )
}
