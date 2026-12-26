import type { Category, DiagnosticDraft, PageRoute, Product } from '@/types/domain'
import { AskHero } from '@/components/home/AskHero'
import { FeaturedPartsSection } from '@/components/home/FeaturedPartsSection'
import { BuildBand, LaptopParts, RepairSteps } from '@/components/home/HomeSections'

export function HomePage({ categories, featured, totalProducts, onNavigate, onSelectProduct, onQuickAdd, onBrowseCategory, onBuild, onAsk }: {
  categories: Category[]
  featured: Product[]
  totalProducts: number
  onNavigate: (route: PageRoute) => void
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onBrowseCategory: (categoryCode: string) => void
  onBuild: (purpose: string, budget: number) => void
  onAsk: (draft: DiagnosticDraft) => void
}) {
  return <>
    <AskHero categories={categories} onAsk={onAsk} onBrowse={onBrowseCategory} />
    <LaptopParts categories={categories} onBrowse={onBrowseCategory} />
    <FeaturedPartsSection products={featured} total={totalProducts} onSelectProduct={onSelectProduct}
      onQuickAdd={onQuickAdd} onViewAll={() => onNavigate('store')} />
    <BuildBand onBuild={onBuild} />
    <RepairSteps onNavigate={onNavigate} />
  </>
}
