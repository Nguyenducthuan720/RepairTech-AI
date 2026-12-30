import type { PageRoute } from '@/types/domain'

/** One readable address per page, so refresh, Back and shared links work. */
const PATHS: Record<Exclude<PageRoute, 'part-detail'>, string> = {
  home: '/', store: '/linh-kien', cart: '/gio-hang', ai: '/chan-doan', 'pc-build': '/build-pc',
  repair: '/dat-lich', tracking: '/don-hang', dashboard: '/dieu-hanh', account: '/tai-khoan',
  'payment-result': '/thanh-toan', lookup: '/tra-cuu',
}

/** Administrators see their portal here instead of the storefront. */
export const ADMIN_PATH = '/quan-tri'

export type Place = {
  route: PageRoute
  productId?: string
  category?: string
  brand?: string
  query?: string
  tab?: string
  orderId?: string
}

export function toPath({ route, productId, category, brand, query, tab, orderId }: Place) {
  if (route === 'part-detail') return '/linh-kien/' + productId
  const params = new URLSearchParams()
  if (category) params.set('nhom', category)
  if (brand) params.set('hang', brand)
  if (query) params.set('q', query)
  if (tab) params.set('muc', tab)
  if (orderId) params.set('don', orderId)
  const search = params.toString()
  return PATHS[route] + (search ? '?' + search : '')
}

export function fromLocation(): Place {
  const path = window.location.pathname.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(window.location.search)
  const productId = path.match(/^\/linh-kien\/([0-9a-f-]{36})$/i)?.[1]
  if (productId) return { route: 'part-detail', productId }
  const route = (Object.keys(PATHS) as (keyof typeof PATHS)[]).find(key => PATHS[key] === path) ?? 'home'
  return {
    route, category: params.get('nhom') ?? '', brand: params.get('hang') ?? '', query: params.get('q') ?? '',
    tab: params.get('muc') ?? undefined, orderId: params.get('don') ?? undefined,
  }
}
