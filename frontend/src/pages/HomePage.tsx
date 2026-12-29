import type { Category, PageRoute, Product } from '@/types/domain'
import { ShopHero } from '@/components/home/ShopHero'
import { FeaturedPartsSection } from '@/components/home/FeaturedPartsSection'
import { BuildBand, LaptopParts, RepairSteps } from '@/components/home/HomeSections'

export function HomePage({ categories, featured, totalProducts, onNavigate, onSelectProduct, onQuickAdd, onBrowseCategory, onBuild, onLookup }: {
  categories: Category[]
  featured: Product[]
  totalProducts: number
  onNavigate: (route: PageRoute) => void
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onBrowseCategory: (categoryCode: string) => void
  onBuild: (purpose: string, budget: number) => void
  onLookup: (phone: string) => void
}) {
  return <div className="pb-14 sm:pb-16">
    <ShopHero categories={categories} onNavigate={onNavigate} onBrowse={onBrowseCategory} onLookup={onLookup} />
    <FeaturedPartsSection products={featured} total={totalProducts} onSelectProduct={onSelectProduct}
      onQuickAdd={onQuickAdd} onViewAll={() => onNavigate('store')} />
    <LaptopParts categories={categories} onBrowse={onBrowseCategory} />
    <RepairSteps onNavigate={onNavigate} />
    <BuildBand onBuild={onBuild} />
  </div>
}
