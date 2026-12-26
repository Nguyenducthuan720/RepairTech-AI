import { useEffect, useState } from 'react'
import { adminApi, type AdminRefund } from '@/lib/admin-api'
import { money } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'
import { AdminPanel, EmptyState, formatDateTime, SkeletonRows, StatusBadge } from '@/pages/admin/components/AdminPrimitives'

const METHODS: Record<string, string> = { cod: 'Tiền mặt khi giao', cash: 'Tiền mặt tại cửa hàng', vnpay_sandbox: 'VNPay' }
const code = (id: string) => '#' + id.slice(0, 8).toUpperCase()

export function RefundsPanel({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [rows, setRows] = useState<AdminRefund[]>()
  const [asking, setAsking] = useState<{ id: string; status: 'succeeded' | 'failed' }>()
  const { busy, error, notice, run } = useAction()
  const load = async () => setRows(await adminApi.refunds())
  // A reload after a decision must keep the message about that decision on screen.
  useEffect(() => { if (rows) load().catch(() => {}); else void run(load) }, [refreshKey])

  const decide = (id: string, status: 'succeeded' | 'failed') => void run(async () => {
    await adminApi.resolveRefund(id, status)
    setAsking(undefined)
    await load()
    onChanged()
  }, status === 'succeeded' ? 'Đã ghi nhận hoàn tiền.' : 'Đã đóng phiếu hoàn. Cửa hàng có thể lập phiếu mới.')

  return <div className="space-y-4">
    <Message error={error} notice={notice} />
    <AdminPanel title="Phiếu hoàn tiền" subtitle="Cửa hàng lập phiếu. Chỉ xác nhận khi tiền đã về tay khách.">
      {!rows ? !error && <SkeletonRows rows={4} /> : !rows.length
        ? <EmptyState title="Chưa có phiếu hoàn tiền" hint="Khi cửa hàng nhận lại hàng và lập phiếu hoàn, phiếu sẽ hiện ở đây." />
        : <ul className="divide-y divide-outline-variant/60">
          {rows.map(r => <li key={r.id} className="p-5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2"><strong className="text-lg">{money(r.amount)}</strong><StatusBadge status={r.status} label={r.status === 'pending' ? 'Chờ chuyển tiền' : undefined}/></p>
                <p className="mt-1">{r.repairOrderId ? 'Đơn sửa ' + code(r.repairOrderId) : 'Đơn ' + r.orderIds.map(code).join(', ')} · {r.shops.join(', ')}</p>
                <p className="mt-1 text-on-surface-variant">{r.reason} · Mã {r.reference} · {METHODS[r.method] ?? r.method} · {formatDateTime(r.createdAt)}</p>
              </div>
              {r.status === 'pending' && asking?.id !== r.id && <div className="flex flex-wrap gap-2">
                <Button className="h-11" disabled={busy} onClick={() => setAsking({ id: r.id, status: 'succeeded' })}>Đã hoàn tiền</Button>
                <Button className="h-11" variant="outline" disabled={busy} onClick={() => setAsking({ id: r.id, status: 'failed' })}>Không hoàn được</Button>
              </div>}
            </div>
            {asking?.id === r.id && <div role="group" aria-label="Xác nhận" className="mt-3 rounded-xl bg-surface-container-low p-4">
              <p>{asking.status === 'succeeded' ? `Khách đã nhận đủ ${money(r.amount)}? Phiếu sẽ khóa lại, không sửa được nữa.` : 'Đóng phiếu này vì chưa chuyển được tiền? Phiếu sẽ khóa lại, không sửa được nữa.'}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button className="h-11" disabled={busy} variant={asking.status === 'failed' ? 'danger' : 'default'} onClick={() => decide(r.id, asking.status)}>Xác nhận</Button>
                <Button className="h-11" variant="outline" onClick={() => setAsking(undefined)}>Quay lại</Button>
              </div>
            </div>}
          </li>)}
        </ul>}
    </AdminPanel>
  </div>
}
