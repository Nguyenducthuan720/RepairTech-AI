import { useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { accountApi, type Notice } from '@/lib/shop-api'

export const noticeTime = (value: string) => new Date(value).toLocaleString('vi-VN', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
})

// Some phone browsers have the API but only allow it from a service worker.
const canAlert = 'Notification' in window && !/Android|iPhone|iPad/i.test(navigator.userAgent)

/**
 * Opening the panel marks everything as read; what was new stays highlighted until it closes.
 * Without `onOpenAll` (the portals have no notification page) the panel itself lists more.
 */
export function NotificationBell({ className, onSelect, onOpenAll }: {
  className: string
  onSelect: (notice: Notice) => void
  onOpenAll?: () => void
}) {
  const [data, setData] = useState<{ unreadCount: number; items: Notice[] }>({ unreadCount: 0, items: [] })
  const [open, setOpen] = useState(false)
  const [permission, setPermission] = useState(() => canAlert ? Notification.permission : 'denied')
  const box = useRef<HTMLDivElement>(null)
  const seen = useRef<Set<string>>(undefined)
  const limit = onOpenAll ? 6 : 30

  useEffect(() => {
    let active = true
    const load = () => accountApi.notifications(limit).then(next => {
      if (!active) return
      setData(next)
      if (open && next.unreadCount && !document.hidden) {
        void accountApi.readAll().then(() => { if (active) setData(d => ({ ...d, unreadCount: 0 })) }).catch(() => {})
      }
      const fresh = seen.current ? next.items.filter(n => !n.readAt && !seen.current!.has(n.id)) : []
      seen.current = new Set(next.items.map(n => n.id))
      if (!fresh.length) return
      window.dispatchEvent(new Event('notifications:arrived'))
      if (canAlert && Notification.permission === 'granted' && document.hidden) {
        new Notification('RepairTech AI', { body: fresh[0].body, tag: fresh[0].id })
      }
    }).catch(() => {})
    void load()
    const timer = setInterval(load, 60_000)
    window.addEventListener('notifications:changed', load)
    return () => { active = false; clearInterval(timer); window.removeEventListener('notifications:changed', load) }
  }, [open, limit])

  // Show the count on the browser tab, for a shop working in another one.
  useEffect(() => {
    const title = document.title.replace(/^\(\d+\+?\) /, '')
    document.title = data.unreadCount ? `(${data.unreadCount > 99 ? '99+' : data.unreadCount}) ${title}` : title
    return () => { document.title = document.title.replace(/^\(\d+\+?\) /, '') }
  }, [data.unreadCount])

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
      {open && <div className="absolute z-20 right-3 sm:right-0 top-14 sm:top-12 w-[min(92vw,360px)] rounded-xl bg-white text-on-surface shadow-xl border border-outline-variant overflow-hidden">
        <p className="px-4 py-3 font-semibold border-b border-outline-variant">Thông báo</p>
        {permission === 'default' && <button type="button" className="w-full px-4 py-3 text-left text-sm text-primary border-b border-outline-variant hover:bg-surface-container-low"
          onClick={() => void Notification.requestPermission().then(setPermission)}>
          <span className="font-semibold">Báo trên màn hình khi có tin mới</span>
          <span className="block text-on-surface-variant">Hoạt động khi trang web đang mở ở tab khác.</span></button>}
        {data.items.length ? <ul className="divide-y divide-outline-variant max-h-80 overflow-auto">
          {data.items.map(n => <li key={n.id}><button type="button" onClick={() => { setOpen(false); onSelect(n) }}
            className={'block w-full px-4 py-3 text-left text-sm hover:bg-surface-container-low ' + (n.readAt ? '' : 'bg-secondary-container/50 font-medium')}>
            {n.body}<time className="block mt-1 text-xs font-normal text-on-surface-variant" dateTime={n.createdAt}>{noticeTime(n.createdAt)}</time>
          </button></li>)}
        </ul> : <p className="px-4 py-8 text-sm text-center text-on-surface-variant">Chưa có thông báo nào.</p>}
        {onOpenAll && <button type="button" className="w-full py-3 text-sm font-semibold text-primary border-t border-outline-variant hover:bg-surface-container-low"
          onClick={() => { setOpen(false); onOpenAll() }}>Xem tất cả</button>}
      </div>}
    </div>
  )
}
