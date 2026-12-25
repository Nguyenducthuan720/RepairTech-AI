import { useEffect, useState } from 'react'
import { partImageUrl } from '@/lib/shop-api'

interface PartImageProps {
  imageUrl?: string | null
  categoryCode?: string | null
  alt: string
  className?: string
  loading?: 'lazy' | 'eager'
}

export function PartImage({
  imageUrl,
  categoryCode,
  alt,
  className,
  loading = 'lazy',
}: PartImageProps) {
  const code = (categoryCode || 'OTHER').toUpperCase()
  const fallback = `/api/v1/part-illustrations/${encodeURIComponent(code)}`
  const initial = partImageUrl({ imageUrl: imageUrl ?? null, categoryCode: code })
  const [src, setSrc] = useState(initial)

  useEffect(() => {
    setSrc(partImageUrl({ imageUrl: imageUrl ?? null, categoryCode: code }))
  }, [imageUrl, code])

  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      className={className}
      onError={() => {
        if (src !== fallback) setSrc(fallback)
      }}
    />
  )
}
