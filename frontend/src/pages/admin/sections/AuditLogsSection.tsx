import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { adminApi, type AdminAuditLog } from '@/lib/admin-api'
import { ApiError } from '@/lib/shop-api'
import {
  AdminAlert, AdminPanel, AdminSectionHeader, EmptyState, formatDateTime, SkeletonRows,
} from '@/pages/admin/components/AdminPrimitives'

const ENTITY_OPTIONS = [
  { value: '', label: 'Tất cả đối tượng' },
  { value: 'users', label: 'Tài khoản (users)' },
  { value: 'providers', label: 'Cửa hàng (providers)' },
  { value: 'products', label: 'Sản phẩm (products)' },
  { value: 'knowledge_documents', label: 'Tri thức AI (knowledge_documents)' },
  { value: 'product_compatibility', label: 'Tương thích (product_compatibility)' },
  { value: 'service_prices', label: 'Bảng giá công (service_prices)' },
  { value: 'orders', label: 'Đơn hàng (orders)' },
  { value: 'repair_orders', label: 'Đơn sửa chữa (repair_orders)' },
  { value: 'disputes', label: 'Khiếu nại (disputes)' },
  { value: 'ai_feedback', label: 'Phản hồi AI (ai_feedback)' },
]

export function AuditLogsSection({ refreshKey }: { refreshKey: number }) {
  const [entity, setEntity] = useState('')
  const [limit, setLimit] = useState(50)
  const [logs, setLogs] = useState<AdminAuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedId, setExpandedId] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    adminApi.auditLogs(entity, limit)
      .then(rows => { if (active) setLogs(rows) })
      .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được nhật ký kiểm toán.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [entity, limit, refreshKey])

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Nhật ký kiểm toán (Audit Logs)"
        description="Truy vết đầy đủ các thay đổi dữ liệu quan trọng kèm ảnh chụp trước/sau (before/after) trên PostgreSQL."
      />

      <AdminAlert kind="error" message={err} />

      <AdminPanel
        title={`Bản ghi kiểm toán (${logs.length})`}
        toolbar={
          <>
            <select
              aria-label="Lọc theo bảng đối tượng"
              value={entity}
              onChange={e => setEntity(e.target.value)}
              className="h-9 rounded-lg border border-outline-variant bg-white px-3 text-xs font-medium"
            >
              {ENTITY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <select
              aria-label="Số dòng hiển thị"
              value={limit}
              onChange={e => setLimit(Number(e.target.value))}
              className="h-9 rounded-lg border border-outline-variant bg-white px-3 text-xs font-medium"
            >
              <option value={25}>25 dòng</option>
              <option value={50}>50 dòng</option>
              <option value={100}>100 dòng</option>
              <option value={200}>200 dòng</option>
            </select>
          </>
        }
      >
        {loading ? (
          <SkeletonRows rows={7} />
        ) : logs.length === 0 ? (
          <EmptyState title="Không có bản ghi kiểm toán khớp bộ lọc" hint="Chọn 'Tất cả đối tượng' để xem toàn bộ lịch sử hệ thống." />
        ) : (
          <div className="divide-y divide-outline-variant/60">
            {logs.map(log => {
              const isOpen = expandedId === log.id
              const hasDiff = Boolean(log.before || log.after)
              return (
                <div key={log.id}>
                  <button
                    type="button"
                    disabled={!hasDiff}
                    onClick={() => hasDiff && setExpandedId(isOpen ? '' : log.id)}
                    className="w-full px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-left text-sm hover:bg-surface-container-low/40 disabled:opacity-100 disabled:cursor-default"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-outline w-4 shrink-0">
                        {hasDiff ? (isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />) : null}
                      </span>
                      <span className="font-mono text-xs font-semibold text-on-surface">{log.entity}</span>
                      <span className="px-2 py-0.5 rounded bg-surface-container text-[11px] font-mono font-semibold text-primary">
                        {log.action}
                      </span>
                      {log.actorId && (
                        <span className="font-mono text-[11px] text-on-surface-variant hidden sm:inline">
                          actor:{log.actorId.slice(0, 8)}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-on-surface-variant tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </button>

                  {isOpen && hasDiff && (
                    <div className="px-5 pb-4 pt-2 bg-surface-container-low border-t border-outline-variant/60 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-lg bg-white border border-outline-variant p-3">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1.5">Trước thay đổi (before)</p>
                        <pre className="text-[11px] font-mono text-on-surface overflow-x-auto max-h-48">
                          {log.before ? JSON.stringify(log.before, null, 2) : 'null'}
                        </pre>
                      </div>
                      <div className="rounded-lg bg-white border border-outline-variant p-3">
                        <p className="text-[11px] font-semibold text-primary mb-1.5">Sau thay đổi (after)</p>
                        <pre className="text-[11px] font-mono text-on-surface overflow-x-auto max-h-48">
                          {log.after ? JSON.stringify(log.after, null, 2) : 'null'}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </AdminPanel>
    </div>
  )
}
