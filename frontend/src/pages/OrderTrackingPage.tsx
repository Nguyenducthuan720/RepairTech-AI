import { useEffect, useRef, useState } from 'react'
import { ArrowRight, LogIn, Package, RefreshCw, Search, ShieldCheck, Wrench } from 'lucide-react'
import { ApiError, trackingApi, type Dispute, type Order } from '@/lib/shop-api'
import type { PageRoute, RepairOrderSummary, RepairRequestSummary, WarrantyItem } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { Button } from '@/components/ui/button'
import { TrackingTimelineCard, RepairTimeline, orderLabels, shortId, type TrackingTab } from '@/components/tracking/TrackingTimelineCard'
import { ElectronicWarrantyCard } from '@/components/tracking/ElectronicWarrantyCard'

const tabs = [
  { key: 'orders', name: 'Linh kiện', icon: Package },
  { key: 'repairs', name: 'Sửa chữa', icon: Wrench },
  { key: 'warranties', name: 'Bảo hành', icon: ShieldCheck },
] as const

export function OrderTrackingPage({ shop, onNavigate, initialTab, initialOrderId }: {
  shop: ShopController
  onNavigate: (route: PageRoute) => void
  initialTab: TrackingTab
  initialOrderId?: string
}) {
  const [tab, setTab] = useState(initialTab)
  const [orders, setOrders] = useState<Order[]>([])
  const [repairs, setRepairs] = useState<RepairOrderSummary[]>([])
  const [requests, setRequests] = useState<RepairRequestSummary[]>([])
  const [warranties, setWarranties] = useState<WarrantyItem[]>([])
  const [disputes, setDisputes] = useState<Dispute[]>([])
  const [expanded, setExpanded] = useState(initialOrderId)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [limit, setLimit] = useState(10)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<{ id: string; action: 'cancel' | 'receive' }>()
  const dialog = useRef<HTMLDialogElement>(null)
  const generation = useRef(0)

  async function loadAll() {
    if (!shop.profile) return
    const request = ++generation.current
    setBusy(true)
    setError('')
    const [ord, ro, rq, wr, ds] = await Promise.allSettled([
      trackingApi.orders(), trackingApi.repairOrders(), trackingApi.repairRequests(), trackingApi.warranties(), trackingApi.disputes(),
    ])
    if (request !== generation.current) return
    const failed: string[] = []
    if (ord.status === 'fulfilled') setOrders(ord.value)
    else failed.push('đơn linh kiện')
    // A shop member's list also holds the shop's jobs. This page shows only what the user ordered.
    if (ro.status === 'fulfilled') setRepairs(ro.value.filter(r => r.customerId === shop.profile?.id))
    else failed.push('đơn sửa chữa')
    if (rq.status === 'fulfilled') setRequests(rq.value.filter(r => r.customerId === shop.profile?.id))
    else failed.push('yêu cầu sửa chữa')
    if (wr.status === 'fulfilled') setWarranties(wr.value)
    else failed.push('phiếu bảo hành')
    if (ds.status === 'fulfilled') setDisputes(ds.value)
    else failed.push('khiếu nại')
    if (failed.length) setError('Không tải được ' + failed.join(', ') + '. Hãy thử làm mới.')
    setBusy(false)
  }

  useEffect(() => {
    void loadAll()
    return () => { generation.current++ }
  }, [shop.profile?.id])

  useEffect(() => {
    if (pending) dialog.current?.showModal()
    else dialog.current?.close()
  }, [pending])

  async function confirmAction() {
    if (!pending || busy) return
    const { id, action } = pending
    setPending(undefined)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const update = action === 'cancel' ? await trackingApi.cancelOrder(id) : await trackingApi.confirmDelivery(id)
      setOrders(prev => prev.map(o => o.id === id ? { ...o, ...update } : o))
      setNotice((action === 'cancel' ? 'Đã hủy đơn ' : 'Đã xác nhận nhận hàng cho đơn ') + shortId(id) + '.')
      await loadAll()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Chưa cập nhật được đơn. Hãy làm mới và thử lại.')
    } finally {
      setBusy(false)
      window.scrollTo({ top: 0 })
    }
  }

  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError('')
    setNotice('')
    let failure = ''
    try {
      await work()
    } catch (err) {
      failure = err instanceof ApiError ? err.message : 'Chưa thực hiện được. Hãy thử lại.'
    }
    await loadAll()
    if (failure) setError(failure)
    else setNotice(message)
    window.scrollTo({ top: 0 })
    return !failure
  }

  async function claim(id: string, description: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await trackingApi.createWarrantyRequest(id, description)
      setNotice('Đã gửi yêu cầu bảo hành.')
      await loadAll()
      return true
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Chưa gửi được yêu cầu bảo hành.')
      return false
    } finally {
      setBusy(false)
      window.scrollTo({ top: 0 })
    }
  }

  const history = [
    ...repairs.map(repair => ({ repair, request: requests.find(r => r.id === repair.requestId), entry: repair })),
    ...requests.filter(r => !repairs.some(o => o.requestId === r.id)).map(request => ({ repair: undefined, request, entry: request })),
  ].sort((a,b) => Date.parse(b.entry.createdAt) - Date.parse(a.entry.createdAt))
  const counts = { orders: orders.length, repairs: history.length, warranties: warranties.length }
  const term = query.trim().toLowerCase().replace(/^#/, '')
  const filtered = orders.filter(o => (!status || status === o.status) &&
    [o.id, o.seller, ...o.items.flatMap(i => [i.name, i.sku])].some(text => text?.toLowerCase().includes(term)))
  if (initialOrderId) filtered.sort((a,b) => Number(b.id === initialOrderId) - Number(a.id === initialOrderId))

  return (
    <div className="shop-page max-w-[1120px]">
      <header className="flex flex-wrap justify-between items-center gap-3 mb-6">
        <h1 className="shop-title">Đơn hàng của tôi</h1>
        {shop.profile && <Button variant="outline" className="text-base h-12 rounded-xl bg-white" disabled={busy}
          onClick={() => { setNotice(''); void loadAll() }}>
          <RefreshCw size={18} className={busy ? 'motion-safe:animate-spin' : ''}/> Làm mới
        </Button>}
      </header>
      {!shop.ready ? <p role="status">Đang tải…</p> : !shop.profile ?
        <section className="shop-sheet text-center py-14">
          <Package className="mx-auto mb-5 text-primary" strokeWidth={1.5} size={54}/>
          <h2 className="shop-heading">Đăng nhập để xem đơn hàng</h2>
          <p className="mt-3 mb-6 text-on-surface-variant">Theo dõi giao hàng, lịch sửa chữa và phiếu bảo hành của bạn.</p>
          <Button className="text-base h-12 px-6" onClick={() => shop.open('login')}><LogIn size={19}/>Đăng nhập</Button>
        </section> :
        <div className="flex flex-col gap-5">
          <div role="group" aria-label="Loại đơn" className="grid grid-cols-3 sm:flex sm:gap-7 border-b border-slate-300">
            {tabs.map(({key,name,icon:Icon}) => <button key={key} aria-pressed={tab === key}
              onClick={() => { setTab(key); setNotice('') }}
              className="flex flex-col sm:flex-row items-center gap-1.5 sm:gap-2.5 justify-center py-4 sm:px-2 border-b-[3px] border-transparent text-[15px] sm:text-lg font-semibold text-on-surface-variant hover:text-primary aria-pressed:text-primary aria-pressed:border-primary">
              <Icon size={21}/><span>{name}<span className="hidden sm:inline font-medium"> ({counts[key]})</span></span>
            </button>)}
          </div>
          {notice && <p role="status" className="rounded-xl bg-secondary-container text-on-secondary-container p-4">{notice}</p>}
          {error && <p role="alert" className="rounded-xl bg-error-container text-on-error-container p-4">{error}</p>}

          {tab === 'orders' && orders.length > 0 && (
            <div className="flex flex-col sm:flex-row gap-3">
              <label className="relative flex-1">
                <Search size={20} className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-variant"/>
                <input type="search" aria-label="Tìm đơn hàng" placeholder="Tìm mã đơn, tên sản phẩm hoặc cửa hàng" className="shop-input pl-12"
                  value={query} onChange={e => { setQuery(e.target.value); setLimit(10) }}/>
              </label>
              <select aria-label="Trạng thái đơn" className="shop-input sm:w-64" value={status} onChange={e => { setStatus(e.target.value); setLimit(10) }}>
                <option value="">Tất cả trạng thái</option>
                {Object.entries(orderLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>)}
          {busy && !counts[tab] ? <div role="status" className="shop-sheet">Đang tải dữ liệu…</div>
            : error && !counts[tab] ? null
            : tab === 'orders' ? <>
              {filtered.slice(0,limit).map(o => <TrackingTimelineCard key={o.id} order={o} run={run} disputes={disputes.filter(d => d.orderId === o.id)} expanded={o.id === expanded}
                onToggle={() => setExpanded(o.id === expanded ? undefined : o.id)} busy={busy}
                onAction={action => setPending({ id: o.id, action })}/>)}
              {filtered.length > limit && <Button variant="outline" className="h-12 self-center text-base" onClick={() => setLimit(n => n+10)}>Xem thêm đơn hàng</Button>}
              {!filtered.length && <section className="shop-sheet text-center py-12">
                <Package className="mx-auto text-primary mb-4" size={48} strokeWidth={1.5}/>
                <h2 className="shop-heading">{orders.length ? 'Không tìm thấy đơn phù hợp' : 'Bạn chưa có đơn linh kiện'}</h2>
                <Button className="mt-5 h-12 text-base" onClick={() => { if (orders.length) { setStatus(''); setQuery('') } else onNavigate('store') }}>
                  {orders.length ? 'Xóa bộ lọc' : 'Khám phá linh kiện'}<ArrowRight size={18}/>
                </Button>
              </section>}
            </> : tab === 'repairs' ? <>
              <div className="flex flex-wrap items-center gap-3 justify-between">
                <h2 className="shop-heading">{history.length ? 'Lịch sử sửa chữa' : 'Chưa có yêu cầu sửa chữa'}</h2>
                <div className="flex flex-wrap gap-3">
                  <Button className="h-12 text-base" variant="outline" onClick={() => onNavigate('ai')}>Chẩn đoán AI</Button>
                  <Button className="h-12 text-base" onClick={() => onNavigate('repair')}>Đặt lịch mới</Button>
                </div>
              </div>
              {history.map(({repair,request,entry}) => <RepairTimeline key={entry.id} repair={repair} request={request} latest={repairs.find(r => r.requestId === repair?.requestId)?.id === repair?.id} disputes={disputes.filter(d => d.repairOrderId === repair?.id)} busy={busy} run={run}/>)}
            </> : <ElectronicWarrantyCard warranties={warranties} busy={busy} onSubmitClaim={claim}/>}
        </div>}
      <dialog ref={dialog} onCancel={() => setPending(undefined)} aria-labelledby="order-confirm"
        className="m-auto rounded-2xl p-6 sm:p-8 w-[min(94vw,480px)] text-on-surface">
        {pending && <>
          <h2 id="order-confirm" className="shop-heading">{pending.action === 'cancel' ? 'Hủy đơn ' : 'Đã nhận đơn '}{shortId(pending.id)}?</h2>
          <p className="my-5 text-on-surface-variant">{pending.action === 'cancel' ? 'Sau khi hủy, bạn cần đặt đơn mới nếu muốn mua lại.' : 'Chỉ xác nhận khi bạn đã nhận đủ và kiểm tra các sản phẩm trong đơn.'}</p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button className="text-base h-12" variant="outline" onClick={() => setPending(undefined)}>Quay lại</Button>
            <Button className="text-base h-12" variant={pending.action === 'cancel' ? 'danger' : 'default'} onClick={confirmAction}>
              {pending.action === 'cancel' ? 'Xác nhận hủy' : 'Đã nhận đủ'}
            </Button>
          </div>
        </>}
      </dialog>
    </div>
  )
}
