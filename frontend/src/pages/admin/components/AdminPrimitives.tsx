import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const DATE_TIME_FMT = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
})

const DATE_FMT = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
})

export const formatDateTime = (iso: string | null | undefined) =>
  iso ? DATE_TIME_FMT.format(new Date(iso)) : '—'

export const formatDate = (iso: string | null | undefined) =>
  iso ? DATE_FMT.format(new Date(iso)) : '—'

const STATUS_STYLES: Record<string, { label: string; tone: string }> = {
  active: { label: 'Hoạt động', tone: 'bg-secondary-container text-on-secondary-container' },
  verified: { label: 'Đã xác minh', tone: 'bg-secondary-container text-on-secondary-container' },
  approved: { label: 'Đã duyệt', tone: 'bg-secondary-container text-on-secondary-container' },
  published: { label: 'Đang mở bán', tone: 'bg-secondary-container text-on-secondary-container' },
  completed: { label: 'Hoàn tất', tone: 'bg-secondary-container text-on-secondary-container' },
  delivered: { label: 'Đã giao', tone: 'bg-secondary-container text-on-secondary-container' },
  resolved: { label: 'Đã giải quyết', tone: 'bg-secondary-container text-on-secondary-container' },
  confirmed: { label: 'Đã xác nhận', tone: 'bg-secondary-container text-on-secondary-container' },

  pending: { label: 'Chờ duyệt', tone: 'bg-tertiary-container text-on-tertiary-container' },
  draft: { label: 'Bản nháp', tone: 'bg-tertiary-container text-on-tertiary-container' },
  investigating: { label: 'Đang xác minh', tone: 'bg-tertiary-container text-on-tertiary-container' },
  processing: { label: 'Đang đóng gói', tone: 'bg-tertiary-container text-on-tertiary-container' },
  shipping: { label: 'Đang giao', tone: 'bg-tertiary-container text-on-tertiary-container' },
  scheduled: { label: 'Đã đặt lịch', tone: 'bg-tertiary-container text-on-tertiary-container' },
  inspecting: { label: 'Đang kiểm tra', tone: 'bg-tertiary-container text-on-tertiary-container' },
  repairing: { label: 'Đang sửa chữa', tone: 'bg-tertiary-container text-on-tertiary-container' },
  testing: { label: 'Đang kiểm thử', tone: 'bg-tertiary-container text-on-tertiary-container' },
  awaiting_acceptance: { label: 'Chờ nghiệm thu', tone: 'bg-tertiary-container text-on-tertiary-container' },
  awaiting_approval: { label: 'Chờ khách duyệt giá', tone: 'bg-tertiary-container text-on-tertiary-container' },
  awaiting_additional_approval: { label: 'Chờ khách duyệt phát sinh', tone: 'bg-tertiary-container text-on-tertiary-container' },
  awaiting_settlement: { label: 'Chờ thanh toán', tone: 'bg-tertiary-container text-on-tertiary-container' },
  requested: { label: 'Mới gửi', tone: 'bg-tertiary-container text-on-tertiary-container' },
  quoted: { label: 'Đã báo giá', tone: 'bg-tertiary-container text-on-tertiary-container' },
  sent: { label: 'Đã gửi khách', tone: 'bg-tertiary-container text-on-tertiary-container' },
  in_progress: { label: 'Đang thực hiện', tone: 'bg-tertiary-container text-on-tertiary-container' },
  unknown: { label: 'Chưa xác minh', tone: 'bg-surface-container text-on-surface-variant' },

  locked: { label: 'Đã khóa', tone: 'bg-error-container text-on-error-container' },
  suspended: { label: 'Tạm khóa', tone: 'bg-error-container text-on-error-container' },
  rejected: { label: 'Từ chối', tone: 'bg-error-container text-on-error-container' },
  incompatible: { label: 'Không tương thích', tone: 'bg-error-container text-on-error-container' },
  cancelled: { label: 'Đã hủy', tone: 'bg-error-container text-on-error-container' },
  open: { label: 'Mới mở', tone: 'bg-error-container text-on-error-container' },

  delivery_failed: { label: 'Giao không thành công', tone: 'bg-error-container text-on-error-container' },
  return_requested: { label: 'Khách xin trả hàng', tone: 'bg-error-container text-on-error-container' },
  returned: { label: 'Đã trả hàng', tone: 'bg-surface-container-high text-on-surface-variant' },
  paid: { label: 'Đã thu tiền', tone: 'bg-secondary-container text-on-secondary-container' },
  unpaid: { label: 'Chưa thu tiền', tone: 'bg-tertiary-container text-on-tertiary-container' },
  refund_pending: { label: 'Đang hoàn tiền', tone: 'bg-tertiary-container text-on-tertiary-container' },
  refunded: { label: 'Đã hoàn tiền', tone: 'bg-surface-container-high text-on-surface-variant' },
  succeeded: { label: 'Đã hoàn tiền', tone: 'bg-secondary-container text-on-secondary-container' },
  failed: { label: 'Không hoàn được', tone: 'bg-error-container text-on-error-container' },
  accepted: { label: 'Đã tiếp nhận', tone: 'bg-tertiary-container text-on-tertiary-container' },

  expired: { label: 'Hết hạn', tone: 'bg-surface-container-high text-on-surface-variant' },
  superseded: { label: 'Đã thay bằng bản mới', tone: 'bg-surface-container-high text-on-surface-variant' },
  reconciliation_required: { label: 'Cần đối soát', tone: 'bg-error-container text-on-error-container' },
  archived: { label: 'Đã lưu trữ', tone: 'bg-surface-container-high text-on-surface-variant' },
  closed: { label: 'Đã đóng', tone: 'bg-surface-container-high text-on-surface-variant' },
}

export const statusLabel = (status: string) => STATUS_STYLES[status]?.label ?? status

export const ENTITIES: Record<string, string> = {
  users: 'Tài khoản', user_roles: 'Vai trò', providers: 'Cửa hàng', provider_members: 'Nhân sự cửa hàng', products: 'Linh kiện',
  inventories: 'Tồn kho', orders: 'Đơn linh kiện', quotations: 'Báo giá', quotation_items: 'Mục báo giá', appointments: 'Lịch hẹn',
  repair_orders: 'Đơn sửa chữa', repair_change_requests: 'Phát sinh', payments: 'Thanh toán', payment_transactions: 'Giao dịch',
  refunds: 'Hoàn tiền', product_reviews: 'Đánh giá linh kiện', service_reviews: 'Đánh giá dịch vụ', ai_feedback: 'Phản hồi AI',
}
const ACTIONS: Record<string, string> = { INSERT: 'Tạo mới', UPDATE: 'Cập nhật', DELETE: 'Xóa', HELPFUL: 'Hữu ích', NOT_HELPFUL: 'Chưa hữu ích' }
export const entityLabel = (entity: string) => ENTITIES[entity] ?? entity
/** Says what a log row changed, with the new status when it has one. */
export function describeLog(log: { action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const next = log.after?.status
  const changed = typeof next === 'string' && next !== log.before?.status
  return (ACTIONS[log.action] ?? log.action) + (changed ? ' · ' + statusLabel(next) : '')
}

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const entry = STATUS_STYLES[status] ?? {
    label: status,
    tone: 'bg-surface-container text-on-surface-variant',
  }
  return (
    <span className={cn('inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap', entry.tone)}>
      {label ?? entry.label}
    </span>
  )
}

export function AdminSectionHeader({
  title,
  description,
  actions,
}: {
  title: string
  description: string
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-on-surface">{title}</h1>
        <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">{description}</p>
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  )
}

export function AdminPanel({
  title,
  subtitle,
  toolbar,
  children,
  className,
}: {
  title?: string
  subtitle?: string
  toolbar?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('rounded-xl bg-surface-container-lowest border border-outline-variant overflow-hidden', className)}>
      {(title || toolbar) && (
        <div className="px-5 py-4 border-b border-outline-variant flex flex-wrap items-center justify-between gap-3">
          {title && (
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-on-surface">{title}</h2>
              {subtitle && <p className="text-xs text-on-surface-variant mt-0.5">{subtitle}</p>}
            </div>
          )}
          {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function FilterChips<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (next: T) => void
  options: { value: T; label: string; count?: number }[]
}) {
  return (
    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-surface-container-low border border-outline-variant">
      {options.map(opt => {
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            className={cn(
              'px-3 min-h-10 rounded-md text-sm font-semibold transition-colors',
              active
                ? 'bg-surface-container-lowest text-primary border border-outline-variant'
                : 'text-on-surface-variant hover:text-on-surface border border-transparent',
            )}
          >
            {opt.label}
            {opt.count != null && (
              <span className="ml-1.5 text-xs tabular-nums opacity-80">({opt.count})</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function AdminAlert({ kind, message }: { kind: 'success' | 'error'; message: string }) {
  if (!message) return null
  return (
    <p
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-lg px-4 py-3 text-sm font-medium border',
        kind === 'error'
          ? 'bg-error-container text-on-error-container border-error/25'
          : 'bg-secondary-container text-on-secondary-container border-secondary/25',
      )}
    >
      {message}
    </p>
  )
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-outline-variant/60 p-5 space-y-3" aria-busy="true" aria-label="Đang tải dữ liệu">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="pt-3 first:pt-0 flex items-center justify-between gap-4 animate-pulse">
          <div className="space-y-2 flex-1">
            <div className="h-3.5 w-1/3 rounded bg-surface-container" />
            <div className="h-3 w-1/2 rounded bg-surface-container-low" />
          </div>
          <div className="h-7 w-20 rounded-md bg-surface-container" />
        </div>
      ))}
    </div>
  )
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string
  hint: string
  action?: ReactNode
}) {
  return (
    <div className="px-6 py-10 text-center flex flex-col items-center gap-2">
      <p className="text-sm font-semibold text-on-surface">{title}</p>
      <p className="text-xs text-on-surface-variant max-w-md">{hint}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
