import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2 } from 'lucide-react'
import { adminApi, type AdminAuditLog, type AdminStats, type AdminTrends, type AiAdminMetrics, type TrendRange } from '@/lib/admin-api'
import { ApiError, money } from '@/lib/shop-api'
import { BarList, ColumnChart, type Point } from '@/components/ui/Charts'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  AdminAlert, AdminPanel, AdminSectionHeader, describeLog, EmptyState, entityLabel, FilterChips, formatDateTime, SkeletonRows, statusLabel,
} from '@/pages/admin/components/AdminPrimitives'

export type AdminSectionId =
  | 'overview' | 'providers' | 'products' | 'orders' | 'disputes' | 'knowledge' | 'catalog-compat' | 'users' | 'audit'

const RANGES: { value: string; label: string }[] = [
  { value: '7', label: '7 ngày' }, { value: '30', label: '30 ngày' }, { value: '90', label: '90 ngày' },
]
const pct = (rate: number | null | undefined) => rate == null ? 'Chưa có' : (rate * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '%'
const card = 'rounded-xl border border-outline-variant bg-surface-container-lowest p-5'
const dayMonth = (iso: string) => iso.slice(8) + '/' + iso.slice(5, 7)

/** Daily columns up to a month. Three months are read by week. */
function toPoints(daily: AdminTrends['daily']): Point[] {
  const size = daily.length > 31 ? 7 : 1
  const points: Point[] = []
  for (let end = daily.length; end > 0; end -= size) {
    const group = daily.slice(Math.max(0, end - size), end)
    const sum = (key: 'orders' | 'repairs' | 'analyses' | 'partsRevenue' | 'repairRevenue') => group.reduce((n, d) => n + d[key], 0)
    const first = dayMonth(group[0].date), last = dayMonth(group[group.length - 1].date)
    points.unshift({
      label: first, title: first === last ? 'Ngày ' + first : `${first} – ${last}`,
      values: { orders: sum('orders'), repairs: sum('repairs'), analyses: sum('analyses'), parts: sum('partsRevenue'), work: sum('repairRevenue') },
    })
  }
  return points
}

function Change({ now, before, days }: { now: number; before: number; days: number }) {
  if (!before) return <p className="mt-1 text-sm text-on-surface-variant">{now ? `${days} ngày trước đó chưa có` : 'Chưa phát sinh'}</p>
  const change = Math.round((now - before) / before * 100)
  return <p className="mt-1 text-sm text-on-surface-variant">
    <strong className={cn('font-semibold', change < 0 ? 'text-error' : 'text-primary')}>{change > 0 ? '+' : ''}{change}%</strong> so với {days} ngày trước đó
  </p>
}

export function OverviewSection({ stats, aiMetrics, recentLogs, loading, refreshKey, onJump }: {
  stats: AdminStats | null
  aiMetrics: AiAdminMetrics | null
  recentLogs: AdminAuditLog[]
  loading: boolean
  refreshKey: number
  onJump: (section: AdminSectionId) => void
}) {
  const [range, setRange] = useState<TrendRange>(30)
  const [trends, setTrends] = useState<AdminTrends>()
  const [stale, setStale] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setStale(true)
    setError('')
    adminApi.trends(range)
      .then(t => { if (active) setTrends(t) })
      .catch(e => { if (active) setError(e instanceof ApiError ? e.message : 'Không tải được số liệu biểu đồ.') })
      .finally(() => { if (active) setStale(false) })
    return () => { active = false }
  }, [range, refreshKey])

  const points = useMemo(() => trends ? toPoints(trends.daily) : [], [trends])
  const queue = stats ? [
    { label: 'khiếu nại đang mở', count: stats.openDisputes, section: 'disputes' as const },
    { label: 'cửa hàng chờ xác minh', count: stats.providers.pending, section: 'providers' as const },
    { label: 'linh kiện chờ duyệt', count: stats.products.pending, section: 'products' as const },
    { label: 'tài liệu AI chờ duyệt', count: stats.knowledgeDocuments.draft, section: 'knowledge' as const },
  ].filter(q => q.count > 0) : []

  if (loading && !stats) return <div className="space-y-6">
    <AdminSectionHeader title="Tổng quan" description="Đang tải số liệu…" />
    <AdminPanel><SkeletonRows rows={6} /></AdminPanel>
  </div>

  return (
    <div className="space-y-6">
      <AdminSectionHeader title="Tổng quan" description="Việc cần xử lý, tình hình bán hàng, sửa chữa và chẩn đoán AI." />

      {stats && <section aria-label="Việc cần xử lý" className="rounded-xl bg-board p-5 text-white">
        <h2 className="font-semibold">Việc cần xử lý</h2>
        {!queue.length ? <p className="mt-2 flex items-center gap-2 text-secondary-container"><CheckCircle2 size={18} aria-hidden="true"/>Không còn việc nào tồn đọng.</p>
          : <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {queue.map(q => <li key={q.section} className="overflow-hidden rounded-lg border border-board-line">
              <button type="button" onClick={() => onJump(q.section)} className="group flex min-h-16 w-full items-center gap-3 px-3 py-2 text-left hover:bg-board-line focus-visible:outline-tag">
                <strong className="text-2xl">{q.count.toLocaleString('vi-VN')}</strong>
                <span className="flex-1">{q.label}</span><ArrowRight size={18} aria-hidden="true" className="text-secondary-container"/>
              </button>
            </li>)}
          </ul>}
      </section>}

      <div className="flex flex-wrap items-center gap-3">
        <FilterChips value={String(range)} onChange={v => setRange(Number(v) as TrendRange)} options={RANGES} />
        <span className="text-sm text-on-surface-variant">Áp dụng cho số liệu và biểu đồ bên dưới</span>
      </div>
      <AdminAlert kind="error" message={error} />

      {!trends ? !error && <AdminPanel><SkeletonRows rows={6} /></AdminPanel>
        : <div aria-busy={stale} className={cn('space-y-6 transition-opacity', stale && 'opacity-60')}>
          <dl className="grid grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4 gap-px overflow-hidden rounded-xl border border-outline-variant bg-outline-variant">
            {([
              ['Doanh thu hoàn tất', money(trends.totals.revenue), trends.totals.revenue, trends.previous.revenue],
              ['Đơn linh kiện mới', trends.totals.orders.toLocaleString('vi-VN'), trends.totals.orders, trends.previous.orders],
              ['Đơn sửa chữa mới', trends.totals.repairs.toLocaleString('vi-VN'), trends.totals.repairs, trends.previous.repairs],
              ['Lượt chẩn đoán AI', trends.totals.analyses.toLocaleString('vi-VN'), trends.totals.analyses, trends.previous.analyses],
            ] as const).map(([label, value, now, before]) => <div key={label} className="bg-surface-container-lowest px-5 py-4">
              <dt className="text-sm text-on-surface-variant">{label}</dt>
              <dd><p className="mt-1 text-2xl font-bold">{value}</p><Change now={now} before={before} days={trends.days} /></dd>
            </div>)}
          </dl>

          <div className="grid gap-6 xl:grid-cols-2 items-start">
            <div className={card}><ColumnChart title="Doanh thu theo ngày hoàn tất" points={points} format={money}
              series={[{ key: 'parts', name: 'Linh kiện', tone: 'bg-chart-1' }, { key: 'work', name: 'Sửa chữa', tone: 'bg-chart-2' }]}
              empty="Chưa có đơn nào hoàn tất trong khoảng này." /></div>
            <div className={card}><ColumnChart title="Đơn mới" points={points}
              series={[{ key: 'orders', name: 'Linh kiện', tone: 'bg-chart-1' }, { key: 'repairs', name: 'Sửa chữa', tone: 'bg-chart-2' }]}
              empty="Chưa có đơn mới trong khoảng này." /></div>
            <div className={card}><ColumnChart title="Lượt chẩn đoán AI" points={points}
              series={[{ key: 'analyses', name: 'Lượt chẩn đoán', tone: 'bg-chart-1' }]}
              empty="Chưa có khách nào hỏi AI trong khoảng này." /></div>
            <div className={card}><BarList title="Lỗi AI gợi ý kiểm tra nhiều nhất" rows={trends.topFaults} empty="Chưa có kết quả chẩn đoán gắn với mã lỗi." /></div>
            <div className={card}><BarList title="Đơn linh kiện theo trạng thái" empty="Chưa có đơn linh kiện."
              rows={trends.statuses.orders.map(s => ({ name: s.status === 'pending' ? 'Chờ xác nhận' : statusLabel(s.status), count: s.count }))} /></div>
            <div className={card}><BarList title="Đơn sửa chữa theo trạng thái" empty="Chưa có đơn sửa chữa."
              rows={trends.statuses.repairs.map(s => ({ name: statusLabel(s.status), count: s.count }))} /></div>
          </div>
        </div>}

      <div className="grid gap-6 xl:grid-cols-2 items-start">
        <AdminPanel title="Chất lượng AI" subtitle="Tính từ khi hệ thống hoạt động">
          <dl className="divide-y divide-outline-variant/60 text-sm">
            {([
              ['Hội thoại', (aiMetrics?.conversations ?? 0).toLocaleString('vi-VN'), `${aiMetrics?.analyses ?? 0} lượt chẩn đoán`],
              ['Khách thấy hữu ích', pct(aiMetrics?.feedback.helpfulRate), `${aiMetrics?.feedback.helpful ?? 0}/${aiMetrics?.feedback.total ?? 0} phản hồi`],
              ['Linh kiện gợi ý đã xác minh tương thích', pct(aiMetrics?.recommendations.verifiedRate), `${aiMetrics?.recommendations.verifiedCompatible ?? 0}/${aiMetrics?.recommendations.total ?? 0} gợi ý`],
              ['Chuyển thành yêu cầu sửa', pct(aiMetrics?.repairConversion.rate), `${aiMetrics?.repairConversion.repairRequestsFromAi ?? 0} yêu cầu`],
              ['Thời gian trả lời thường gặp', aiMetrics?.latencyMs.p50 != null ? aiMetrics.latencyMs.p50 < 100 ? 'Dưới 0,1 giây' : (aiMetrics.latencyMs.p50 / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' giây' : 'Chưa có',
                aiMetrics?.latencyMs.p95 != null ? `95% dưới ${(aiMetrics.latencyMs.p95 / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giây` : ''],
            ] as const).map(([label, value, note]) => <div key={label} className="flex items-center justify-between gap-4 px-5 py-3">
              <dt className="text-on-surface-variant">{label}</dt>
              <dd className="shrink-0 text-right"><strong>{value}</strong><span className="block text-on-surface-variant">{note}</span></dd>
            </div>)}
          </dl>
        </AdminPanel>

        <AdminPanel title="Thay đổi gần đây" toolbar={<Button size="sm" variant="outline" onClick={() => onJump('audit')}>Xem nhật ký</Button>}>
          {!recentLogs.length ? <EmptyState title="Chưa có thay đổi" hint="Các thao tác duyệt, khóa và cập nhật đơn sẽ hiện ở đây." />
            : <ul className="divide-y divide-outline-variant/60 text-sm">
              {recentLogs.slice(0, 7).map(log => <li key={log.id} className="flex flex-wrap justify-between gap-x-4 px-5 py-2.5">
                <span><strong className="font-semibold">{entityLabel(log.entity)}</strong> · {describeLog(log)}</span>
                <time dateTime={log.createdAt} className="text-on-surface-variant">{formatDateTime(log.createdAt)}</time>
              </li>)}
            </ul>}
        </AdminPanel>
      </div>
    </div>
  )
}
