import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import { catalogApi } from '@/lib/shop-api'
import type { Category, DeviceModel, Product } from '@/types/domain'

const FEATURED = ['CPU', 'GPU', 'RAM', 'SSD', 'PSU']

export function useCatalogBootstrap() {
  const [models, setModels] = useState<DeviceModel[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [featured, setFeatured] = useState<Product[]>([])
  const [totalProducts, setTotalProducts] = useState(0)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const socket = io({ transports: ['websocket'] })
    socket.on('catalog:changed', () => setRevision(n => n + 1))
    return () => { socket.disconnect() }
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([
      catalogApi.deviceModels().catch(() => []),
      catalogApi.categories().catch(() => []),
      // One group each, so the home page shows the range of the shop.
      Promise.all(FEATURED.map(categoryCode => catalogApi.products(
        new URLSearchParams({ page: '1', pageSize: '2', inStock: 'true', categoryCode })).catch(() => ({ items: [] })))),
    ]).then(([m, c, groups]) => {
      if (!active) return
      setModels(m)
      setCategories(c)
      setFeatured([0, 1].flatMap(i => groups.flatMap(g => g.items[i] ?? [])))
      setTotalProducts(c.reduce((sum, item) => sum + (item.count ?? 0), 0))
    })
    return () => { active = false }
  }, [revision])

  return { models, categories, featured, totalProducts, revision }
}
