import { useState } from 'react'
import { ChevronDown, Phone, ShieldCheck } from 'lucide-react'
import type { RepairShop } from '@/types/domain'
import { Button } from '@/components/ui/button'

/** A device still under warranty needs no paid booking (BR-078). */
export function WarrantyFirst({ onWarranty }: { onWarranty: (query: string) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  return <section className="shop-sheet !py-3">
    <button type="button" aria-expanded={open} aria-controls="warranty-search" onClick={() => setOpen(o => !o)}
      className="flex min-h-11 w-full items-center gap-2.5 text-left">
      <ShieldCheck size={20} className="shrink-0 text-primary" aria-hidden="true"/>
      <span>Máy còn bảo hành? <span className="font-semibold text-primary underline underline-offset-4">Tra phiếu bảo hành</span></span>
      <ChevronDown size={18} className={'shrink-0 text-primary transition-transform ' + (open ? 'rotate-180' : '')} aria-hidden="true"/>
    </button>
    {open && <div id="warranty-search" className="mt-3 pb-3">
      <label className="shop-label max-w-md">Số sê-ri, IMEI hoặc số điện thoại mua hàng
        <input className="shop-input" value={query} onChange={e => setQuery(e.target.value)} maxLength={40} placeholder="0901 234 567"
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (query.trim()) onWarranty(query.trim()) } }}/></label>
      <Button type="button" className="mt-3 h-12 text-base" disabled={query.trim().length < 5} onClick={() => onWarranty(query.trim())}>Tra cứu bảo hành</Button>
      <p className="mt-3 text-sm text-on-surface-variant">Máy còn bảo hành không cần đặt lịch sửa có phí. Tra phiếu xong, bạn gửi yêu cầu trong mục Đơn hàng, tab Bảo hành.</p>
    </div>}
  </section>
}

export function ShopHotlines({ shops }: { shops: RepairShop[] }) {
  const lines = shops.filter(s => s.hotline)
  if (!lines.length) return null
  return <div>
    <h2 className="shop-heading">Muốn đặt lịch qua điện thoại</h2>
    <ul className="mt-2 flex flex-wrap gap-x-8">{lines.map(s => <li key={s.id}>
      <a className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline underline-offset-4" href={'tel:' + s.hotline!.replace(/[^\d+]/g, '')}>
        <Phone size={17} aria-hidden="true"/>{s.hotline}</a> <span className="text-on-surface-variant">{s.name}, {s.city}</span></li>)}</ul>
  </div>
}
