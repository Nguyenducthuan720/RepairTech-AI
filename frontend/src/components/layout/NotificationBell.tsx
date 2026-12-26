import { useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { accountApi, type Notice } from '@/lib/shop-api'

export const noticeTime = (value: string) => new Date(value).toLocaleString('vi-VN', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
})

export function NotificationBell({ className, onOpenAll }: { className: string; onOpenAll: () => void }) {
  const [data, setData] = useState<{ unreadCount: number; items: Notice[] }>({ unreadCount: 0, items: [] })
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    const load = () => accountApi.notifications(6).then(next => { if (active) setData(next) }).catch(() => {})
    void load()
    const timer = setInterval(load, 60_000)
    window.addEventListener('notifications:changed', load)
    return () => { active = false; clearInterval(timer); window.removeEventListener('notifications:changed', load) }
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close) }
  }, [open])

  return (
    <div ref={box} className="sm:relative">
      <button type="button" className={className} aria-expanded={open} onClick={() => setOpen(v => !v)}
        aria-label={data.unreadCount ? `Thông báo, ${data.unreadCount} chưa đọc` : 'Thông báo'}>
        <Bell size={20} aria-hidden="true" />
        {data.unreadCount > 0 && <span className="absolute top-0.5 right-0 grid place-items-center min-w-5 h-5 px-1 rounded-full bg-tag text-on-tag text-xs font-bold tabular-nums">
          {data.unreadCount > 9 ? '9+' : data.unreadCount}</span>}
      </button>
      {open && <div className="absolute right-3 sm:right-0 top-14 sm:top-12 w-[min(92vw,360px)] rounded-xl bg-white text-on-surface shadow-xl border border-outline-variant overflow-hidden">
        <p className="px-4 py-3 font-semibold border-b border-outline-variant">Thông báo</p>
        {data.items.length ? <ul className="divide-y divide-outline-variant max-h-80 overflow-auto">
          {data.items.map(n => <li key={n.id} className={'px-4 py-3 text-sm ' + (n.readAt ? '' : 'bg-secondary-container/50 font-medium')}>
            {n.body}<time className="block mt-1 text-xs font-normal text-on-surface-variant" dateTime={n.createdAt}>{noticeTime(n.createdAt)}</time>
          </li>)}
        </ul> : <p className="px-4 py-8 text-sm text-center text-on-surface-variant">Chưa có thông báo nào.</p>}
        <button type="button" className="w-full py-3 text-sm font-semibold text-primary border-t border-outline-variant hover:bg-surface-container-low"
          onClick={() => { setOpen(false); onOpenAll() }}>Xem tất cả</button>
      </div>}
    </div>
  )
}
