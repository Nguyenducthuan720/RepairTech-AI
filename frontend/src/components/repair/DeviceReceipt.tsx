import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer } from 'lucide-react'
import { ApiError, repairApi, type Receipt } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'

const WHEN = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' })
const when = (iso: string) => WHEN.format(new Date(iso))

/** Opens the hand-over slip both sides sign, ready to print (BR-089). */
export function ReceiptButton({ orderId, label = 'Phiếu nhận máy' }: { orderId: string; label?: string }) {
  const [receipt, setReceipt] = useState<Receipt>()
  const [error, setError] = useState('')
  const open = () => {
    setError('')
    repairApi.receipt(orderId).then(setReceipt).catch(e => setError(e instanceof ApiError ? e.message : 'Chưa mở được phiếu. Hãy thử lại.'))
  }
  return <>
    <Button type="button" variant="outline" className="h-11" onClick={open}><Printer size={17} aria-hidden="true"/>{label}</Button>
    {error && <span role="alert" className="text-sm text-error">{error}</span>}
    {receipt && <ReceiptDialog orderId={orderId} receipt={receipt} onClose={() => setReceipt(undefined)}/>}
  </>
}

/** Taken at the customer's door (BR-104). */
function DevicePhotos({ orderId, count }: { orderId: string; count: number }) {
  const [urls, setUrls] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let made: string[] = []
    Promise.all(Array.from({ length: count }, (_, i) => repairApi.photo(orderId, i + 1))).then(files => {
      if (!active) return
      made = files.map(f => URL.createObjectURL(f))
      setUrls(made)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false; made.forEach(u => URL.revokeObjectURL(u)) }
  }, [orderId, count])
  return <section className="mt-4"><h3 className="font-semibold">Ảnh lúc nhận máy</h3>
    {failed ? <p className="text-on-surface-variant">Chưa tải được ảnh. Hãy đóng rồi mở lại phiếu.</p>
      : <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">{urls.map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer">
        <img src={u} alt={`Ảnh máy ${i + 1}`} className="aspect-square w-full rounded-lg border border-outline-variant object-cover"/></a>)}</div>}</section>
}

function ReceiptDialog({ orderId, receipt: r, onClose }: { orderId: string; receipt: Receipt; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    // The first button is at the bottom, and focusing it would open the slip scrolled down.
    dialog.current?.scrollTo(0, 0)
  }, [])
  const rows: [string, string | null][] = [
    ['Khách hàng', r.customer.name], ['Số điện thoại', r.customer.phone], ['Máy', r.device], ['Số sê-ri hoặc IMEI', r.serialNumber],
    ['Khách báo lỗi', r.symptoms], ['Tình trạng và phụ kiện', r.condition],
    ['Lấy máy tại', r.collectedFrom], ['Nhận lúc', when(r.receivedAt)], ['Lịch hẹn', r.scheduledAt && when(r.scheduledAt)],
    ['Người nhận máy', r.receivedBy], ['Kỹ thuật viên', r.technician],
  ]
  if (!r.collectedFrom) rows.splice(rows.findIndex(([name]) => name === 'Lấy máy tại'), 1)
  // Outside the app's own tree, so printing can hide the page behind it.
  return createPortal(<dialog ref={dialog} onClose={onClose} aria-labelledby="receipt-title"
    className="receipt-dialog m-auto w-[min(94vw,44rem)] max-h-[92dvh] overflow-y-auto rounded-2xl bg-white p-5 sm:p-8 text-on-surface">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-on-surface pb-4">
      <div><p className="font-bold">{r.shop.name}</p><p className="text-sm">{r.shop.address}</p>{r.shop.hotline && <p className="text-sm">Điện thoại: {r.shop.hotline}</p>}</div>
      <p className="text-lg font-bold tabular-nums">{r.code}</p>
    </header>
    <h2 id="receipt-title" className="mt-5 text-center text-xl font-bold">Phiếu nhận máy</h2>
    <dl className="mt-4 divide-y divide-outline-variant">{rows.map(([name, value]) => <div key={name} className="grid gap-x-4 py-2 min-[420px]:grid-cols-[11rem_1fr]">
      <dt className="text-on-surface-variant">{name}</dt><dd className="min-w-0 break-words font-medium">{value || (name === 'Lịch hẹn' ? 'Mang máy tới trực tiếp' : 'Chưa ghi')}</dd></div>)}</dl>
    {r.photos > 0 && <DevicePhotos orderId={orderId} count={r.photos}/>}
    <ul className="mt-4 list-disc space-y-1 pl-5 text-sm">
      <li>Kiểm tra máy miễn phí. Cửa hàng báo giá và chỉ sửa sau khi khách đồng ý.</li>
      <li>Khách nên sao lưu dữ liệu trước khi giao máy.</li>
      <li>Khách giữ phiếu này và đưa lại khi nhận máy.</li>
    </ul>
    <div className="mt-6 grid grid-cols-2 gap-6 pb-16 text-center"><p>Khách giao máy<br/><span className="text-sm">(ký, ghi tên)</span></p><p>Người nhận máy<br/><span className="text-sm">(ký, ghi tên)</span></p></div>
    <div className="flex flex-wrap gap-3 print:hidden"><Button type="button" className="h-12 text-base" onClick={() => window.print()}><Printer size={18} aria-hidden="true"/>In phiếu</Button>
      <Button type="button" variant="ghost" className="h-12 text-base" onClick={() => dialog.current?.close()}>Đóng</Button></div>
  </dialog>, document.body)
}
