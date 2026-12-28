import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Heart } from 'lucide-react'
import { favoritesApi } from '@/lib/shop-api'
import type { Product } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { cn } from '@/lib/utils'

type Favorites = { items: Product[]; loaded: boolean; toggle: (product: Product) => void }
const Context = createContext<Favorites>({ items: [], loaded: false, toggle: () => {} })
export const useFavorites = () => useContext(Context)

export function FavoritesProvider({ shop, children }: { shop: ShopController; children: ReactNode }) {
  const [items, setItems] = useState<Product[]>([])
  const [loaded, setLoaded] = useState(false)
  const id = shop.profile?.id
  useEffect(() => {
    let active = true
    setItems([])
    setLoaded(false)
    if (id) favoritesApi.list().then(rows => { if (active) setItems(rows) }).catch(() => {}).finally(() => { if (active) setLoaded(true) })
    return () => { active = false }
  }, [id])

  function toggle(product: Product) {
    if (!id) return shop.open('login')
    const saved = items.some(p => p.id === product.id)
    const without = (list: Product[]) => list.filter(p => p.id !== product.id)
    const set = (on: boolean) => setItems(list => on ? [product, ...without(list)] : without(list))
    set(!saved)
    void (saved ? favoritesApi.remove(product.id) : favoritesApi.add(product.id)).catch(() => set(saved))
  }
  return <Context.Provider value={{ items, loaded, toggle }}>{children}</Context.Provider>
}

export function FavoriteButton({ product, className }: { product: Product; className?: string }) {
  const { items, toggle } = useFavorites()
  const saved = items.some(p => p.id === product.id)
  return <button type="button" aria-pressed={saved} aria-label={(saved ? 'Bỏ yêu thích ' : 'Yêu thích ') + product.name} onClick={() => toggle(product)}
    className={cn('grid place-items-center size-11 shrink-0 rounded-full bg-white text-on-surface-variant hover:text-primary aria-pressed:text-primary', className)}>
    <Heart size={21} fill={saved ? 'currentColor' : 'none'} aria-hidden="true"/></button>
}
