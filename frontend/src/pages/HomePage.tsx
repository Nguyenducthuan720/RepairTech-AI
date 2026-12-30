import type { Category, PageRoute, Product } from '@/types/domain'
import { ShopHero } from '@/components/home/ShopHero'
import { BuildBand, LaptopParts, RepairSteps } from '@/components/home/HomeSections'
import { ProductShelf } from '@/components/parts/ProductShelf'
import { categoryLabels } from '@/components/parts/categories'

const FIRST = ['CPU', 'GPU']
const MORE = ['RAM', 'SSD', 'MAINBOARD', 'PSU']

export function HomePage({ categories, revision, onNavigate, onSelectProduct, onQuickAdd, onBrowseCategory, onBuild, onLookup }: {
  categories: Category[]
  revision: number
  onNavigate: (route: PageRoute) => void
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onBrowseCategory: (categoryCode: string, brand?: string) => void
  onBuild: (purpose: string, budget: number) => void
  onLookup: (phone: string) => void
}) {
  const shelves = (codes: string[]) => <div className="max-w-[1280px] mx-auto px-3 sm:px-6 pt-6 sm:pt-8 grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6">
    {codes.map(code => categories.find(c => c.code === code)).map(c => c?.count ? <ProductShelf key={c.code} category={c.code}
      title={categoryLabels[c.code]} total={c.count} withBrands revision={revision}
      onSelectProduct={onSelectProduct} onQuickAdd={onQuickAdd} onBrowse={onBrowseCategory} /> : null)}
  </div>
  return <div className="pb-14 sm:pb-16">
    <ShopHero categories={categories} onNavigate={onNavigate} onBrowse={onBrowseCategory} onLookup={onLookup} />
    {shelves(FIRST)}
    <BuildBand onBuild={onBuild} />
    {shelves(MORE)}
    <LaptopParts categories={categories} onBrowse={onBrowseCategory} />
    <RepairSteps onNavigate={onNavigate} />
  </div>
}
