import { ArrowRight, CheckCircle2, Clock3, ShieldAlert } from 'lucide-react'
import type { AdminAuditLog, AdminStats, AiAdminMetrics } from '@/lib/admin-api'
import { Button } from '@/components/ui/button'
import { AdminPanel, AdminSectionHeader, EmptyState, formatDateTime, SkeletonRows } from '@/pages/admin/components/AdminPrimitives'

export type AdminSectionId =
  | 'overview'
  | 'providers'
  | 'products'
  | 'orders'
  | 'disputes'
  | 'knowledge'
  | 'catalog-compat'
  | 'users'
  | 'audit'

const pct = (rate: number | null | undefined) =>
  rate == null ? '—' : `${(rate * 100).toFixed(1)}%`

export function OverviewSection({
  stats,
  aiMetrics,
  recentLogs,
  loading,
  onJump,
}: {
  stats: AdminStats | null
  aiMetrics: AiAdminMetrics | null
  recentLogs: AdminAuditLog[]
  loading: boolean
  onJump: (section: AdminSectionId) => void
}) {
  if (loading && !stats) {
    return (
      <div className="space-y-6">
        <AdminSectionHeader title="Tổng quan hệ thống" description="Theo dõi chỉ số vận hành, chất lượng AI và các hạng mục cần duyệt." />
        <AdminPanel><SkeletonRows rows={6} /></AdminPanel>
      </div>
    )
  }

  const kpis = stats
    ? [
        { label: 'Người dùng', value: stats.users, sub: 'Tài khoản đã đăng ký', target: 'users' as AdminSectionId },
        { label: 'Cửa hàng xác minh', value: stats.providers.verified, sub: `${stats.providers.pending} chờ duyệt`, target: 'providers' as AdminSectionId },
        { label: 'Linh kiện đang bán', value: stats.products.published, sub: `${stats.products.pending} chờ duyệt`, target: 'products' as AdminSectionId },
        { label: 'Đơn linh kiện', value: stats.orders, sub: `${stats.repairOrders} đơn sửa chữa`, target: 'orders' as AdminSectionId },
        { label: 'Tri thức AI đã duyệt', value: stats.knowledgeDocuments.approved, sub: `${stats.knowledgeDocuments.draft} bản nháp`, target: 'knowledge' as AdminSectionId },
        { label: 'Khiếu nại đang mở', value: stats.openDisputes, sub: stats.openDisputes > 0 ? 'Cần xử lý ngay' : 'Không có tồn đọng', target: 'disputes' as AdminSectionId, alert: stats.openDisputes > 0 },
      ]
    : []

  const actionQueue = stats
    ? [
        {
          id: 'providers',
          label: 'Cửa hàng chờ xác minh',
          count: stats.providers.pending,
          hint: 'Kiểm tra hồ sơ đại lý bán linh kiện và cơ sở sửa chữa mới.',
          section: 'providers' as AdminSectionId,
        },
        {
          id: 'products',
          label: 'Linh kiện chờ duyệt mở bán',
          count: stats.products.pending,
          hint: 'Đối chiếu đơn giá, bảo hành và nguồn ảnh trước khi công bố.',
          section: 'products' as AdminSectionId,
        },
        {
          id: 'disputes',
          label: 'Khiếu nại & tranh chấp mở',
          count: stats.openDisputes,
          hint: 'Phản hồi và cập nhật hướng giải quyết cho khách hàng.',
          section: 'disputes' as AdminSectionId,
        },
        {
          id: 'knowledge',
          label: 'Tài liệu tri thức AI ở trạng thái nháp',
          count: stats.knowledgeDocuments.draft,
          hint: 'Thẩm định nội dung và duyệt đưa vào kho RAG phục vụ chẩn đoán.',
          section: 'knowledge' as AdminSectionId,
        },
      ]
    : []

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Tổng quan hệ thống"
        description="Toàn cảnh hoạt động thương mại linh kiện, dịch vụ sửa chữa và hiệu năng chẩn đoán AI."
      />

      {/* Primary KPI Grid — single unified hairline strip */}
      <dl className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden divide-y sm:divide-y-0">
        {kpis.map((item, idx) => (
          <button
            key={item.label}
            type="button"
            onClick={() => onJump(item.target)}
            className={`text-left px-5 py-4 hover:bg-surface-container-low/70 transition-colors border-outline-variant ${
              idx >= 3 ? 'xl:border-t' : ''
            } ${idx % 3 !== 0 ? 'xl:border-l' : ''} ${idx % 2 !== 0 ? 'sm:border-l xl:border-l' : ''} ${
              idx >= 2 ? 'sm:border-t xl:border-t-0' : ''
            }`}
          >
            <dt className="text-xs font-medium text-on-surface-variant flex items-center justify-between gap-2">
              <span>{item.label}</span>
              <ArrowRight size={13} className="text-outline" />
            </dt>
            <dd className={`mt-1.5 text-2xl font-bold tabular-nums ${item.alert ? 'text-error' : 'text-on-surface'}`}>
              {item.value.toLocaleString('vi-VN')}
            </dd>
            <p className={`mt-1 text-xs ${item.alert ? 'text-error font-semibold' : 'text-on-surface-variant'}`}>
              {item.sub}
            </p>
          </button>
        ))}
      </dl>

      {/* Two-column operational workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Action Queue */}
        <AdminPanel
          className="xl:col-span-7"
          title="Hàng đợi cần xử lý"
          subtitle="Truy cập nhanh các danh mục chờ duyệt và phản hồi."
        >
          <ul className="divide-y divide-outline-variant/70">
            {actionQueue.map(row => (
              <li key={row.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-surface-container-low/40 transition-colors">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {row.count > 0 ? (
                      <ShieldAlert size={15} className="text-tertiary shrink-0" />
                    ) : (
                      <CheckCircle2 size={15} className="text-secondary shrink-0" />
                    )}
                    <p className="text-sm font-semibold text-on-surface">{row.label}</p>
                  </div>
                  <p className="text-xs text-on-surface-variant mt-0.5 pl-6">{row.hint}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className={`font-mono text-sm font-semibold tabular-nums ${row.count > 0 ? 'text-tertiary' : 'text-on-surface-variant'}`}>
                    {row.count.toLocaleString('vi-VN')}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => onJump(row.section)}>
                    Mở quản lý
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </AdminPanel>

        {/* Right: AI Evaluation Telemetry */}
        <AdminPanel
          className="xl:col-span-5"
          title="Chỉ số vận hành AI (RAG)"
          subtitle="Thống kê thực tế từ các phiên hội thoại và phân tích chẩn đoán."
          toolbar={
            <Button size="sm" variant="ghost" onClick={() => onJump('knowledge')}>
              Kho tri thức
            </Button>
          }
        >
          <dl className="divide-y divide-outline-variant/60 text-sm">
            <div className="px-5 py-3 flex items-center justify-between">
              <dt className="text-on-surface-variant">Hội thoại / Lượt phân tích</dt>
              <dd className="font-semibold tabular-nums">
                {(aiMetrics?.conversations ?? 0).toLocaleString('vi-VN')} / {(aiMetrics?.analyses ?? 0).toLocaleString('vi-VN')}
              </dd>
            </div>
            <div className="px-5 py-3 flex items-center justify-between">
              <dt className="text-on-surface-variant">Tỷ lệ đề xuất tương thích xác minh</dt>
              <dd className="font-semibold tabular-nums text-primary">
                {pct(aiMetrics?.recommendations?.verifiedRate)}
                <span className="text-xs font-normal text-on-surface-variant ml-1.5">
                  ({aiMetrics?.recommendations?.verifiedCompatible ?? 0}/{aiMetrics?.recommendations?.total ?? 0})
                </span>
              </dd>
            </div>
            <div className="px-5 py-3 flex items-center justify-between">
              <dt className="text-on-surface-variant">Tỷ lệ chuyển đổi sang đặt sửa</dt>
              <dd className="font-semibold tabular-nums">
                {pct(aiMetrics?.repairConversion?.rate)}
                <span className="text-xs font-normal text-on-surface-variant ml-1.5">
                  ({aiMetrics?.repairConversion?.repairRequestsFromAi ?? 0} yêu cầu)
                </span>
              </dd>
            </div>
            <div className="px-5 py-3 flex items-center justify-between">
              <dt className="text-on-surface-variant">Đánh giá hữu ích từ khách</dt>
              <dd className="font-semibold tabular-nums">
                {pct(aiMetrics?.feedback?.helpfulRate)}
                <span className="text-xs font-normal text-on-surface-variant ml-1.5">
                  ({aiMetrics?.feedback?.helpful ?? 0}/{aiMetrics?.feedback?.total ?? 0})
                </span>
              </dd>
            </div>
            <div className="px-5 py-3 flex items-center justify-between">
              <dt className="text-on-surface-variant flex items-center gap-1.5"><Clock3 size={14} /> Độ trễ p50 / p95</dt>
              <dd className="font-mono text-xs font-semibold tabular-nums">
                {aiMetrics?.latencyMs?.p50 != null ? `${aiMetrics.latencyMs.p50} ms` : '—'} /{' '}
                {aiMetrics?.latencyMs?.p95 != null ? `${aiMetrics.latencyMs.p95} ms` : '—'}
              </dd>
            </div>
          </dl>
        </AdminPanel>
      </div>

      {/* Recent Audit Activity */}
      <AdminPanel
        title="Hoạt động kiểm toán gần nhất"
        subtitle="Ghi nhận các thay đổi trạng thái hệ thống mới nhất."
        toolbar={
          <Button size="sm" variant="outline" onClick={() => onJump('audit')}>
            Xem toàn bộ nhật ký
          </Button>
        }
      >
        {recentLogs.length === 0 ? (
          <EmptyState title="Chưa có nhật ký kiểm toán" hint="Các thao tác duyệt, khóa tài khoản và cập nhật dữ liệu sẽ hiển thị tại đây." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                  <th className="py-2.5 px-5 font-semibold">Đối tượng</th>
                  <th className="py-2.5 px-4 font-semibold">Hành động</th>
                  <th className="py-2.5 px-5 font-semibold text-right">Thời gian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/60">
                {recentLogs.slice(0, 8).map(log => (
                  <tr key={log.id} className="hover:bg-surface-container-low/40">
                    <td className="py-2.5 px-5 font-mono text-xs font-medium text-on-surface">{log.entity}</td>
                    <td className="py-2.5 px-4 text-xs font-semibold text-primary">{log.action}</td>
                    <td className="py-2.5 px-5 text-xs text-on-surface-variant text-right tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminPanel>
    </div>
  )
}
