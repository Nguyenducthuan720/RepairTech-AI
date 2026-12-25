import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import { catalogApi } from '@/lib/shop-api'
import type { Category, DeviceModel, Product } from '@/types/domain'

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
      catalogApi.products(new URLSearchParams({ page: '1', pageSize: '4' })).catch(() => ({ items: [], total: 0, page: 1, pageSize: 4 })),
    ]).then(([m, c, p]) => {
      if (!active) return
      setModels(m)
      setCategories(c)
      setFeatured(p.items)
      setTotalProducts(p.total)
    })
    return () => { active = false }
  }, [revision])

  return { models, categories, featured, totalProducts, revision }
}
