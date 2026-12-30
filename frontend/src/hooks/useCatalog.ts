import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import { catalogApi } from '@/lib/shop-api'
import type { Category, DeviceModel } from '@/types/domain'

export function useCatalogBootstrap() {
  const [models, setModels] = useState<DeviceModel[]>([])
  const [categories, setCategories] = useState<Category[]>([])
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
    ]).then(([m, c]) => {
      if (!active) return
      setModels(m)
      setCategories(c)
      setTotalProducts(c.reduce((sum, item) => sum + (item.count ?? 0), 0))
    })
    return () => { active = false }
  }, [revision])

  return { models, categories, totalProducts, revision }
}
