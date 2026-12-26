import { Star } from 'lucide-react'

export function Stars({ value, size = 18 }: { value: number; size?: number }) {
  return <span role="img" aria-label={value.toLocaleString('vi-VN') + ' trên 5 sao'} className="inline-flex">
    {[1, 2, 3, 4, 5].map(n => <Star key={n} size={size} aria-hidden="true"
      className={n <= Math.round(value) ? 'fill-tag text-[#B38600]' : 'text-slate-300'} />)}
  </span>
}
