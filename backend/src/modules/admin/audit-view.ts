import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';

/** Public name of each audited record kind. Table and column names never leave the API. */
const KINDS: Record<string, string> = {
  users: 'account', providers: 'shop', provider_members: 'shop-member', products: 'product', orders: 'order', order_items: 'order',
  quotations: 'quote', repair_orders: 'repair', payments: 'payment', payment_transactions: 'transaction', reviews: 'review',
  ai_feedback: 'ai-feedback',
  // Written before the tables were merged.
  user_roles: 'account', inventories: 'product', stock_movements: 'product', quotation_items: 'quote', appointments: 'repair',
  repair_change_requests: 'quote', refunds: 'transaction', product_reviews: 'review', service_reviews: 'review',
};
export const AUDIT_KINDS = [...new Set(Object.values(KINDS))];
export const auditEntities = (kind: string) => Object.keys(KINDS).filter(entity => KINDS[entity] === kind);

type Format = 'money' | 'number' | 'status' | 'role' | 'yesno' | 'text';
const FIELDS: Record<string, [label: string, format: Format]> = {
  status: ['Trạng thái', 'status'], price: ['Giá bán', 'money'], unit_price: ['Đơn giá', 'money'],
  amount: ['Số tiền', 'money'], refunded: ['Đã hoàn', 'money'], on_hand: ['Tồn kho', 'number'],
  reserved: ['Đang giữ cho khách', 'number'], quantity: ['Số lượng', 'number'], version: ['Lần báo giá', 'number'],
  rating: ['Số sao', 'number'], member_role: ['Vai trò tại cửa hàng', 'role'], active: ['Đang làm việc', 'yesno'],
  comment: ['Góp ý', 'text'], technician_active: ['Là kỹ thuật viên', 'yesno'], visit_status: ['Lịch hẹn', 'status'],
  hold_status: ['Giữ hàng', 'status'], role: ['Vai trò', 'role'], delta_on_hand: ['Thay đổi tồn kho', 'number'], reason: ['Lý do', 'text'],
};

type Values = Record<string, unknown>;
const values = (json: Prisma.JsonValue | null): Values =>
  json && typeof json === 'object' && !Array.isArray(json) ? json as Values : {};
const id = (value: unknown) => typeof value === 'string' ? value : '';
const shortCode = (value: unknown) => id(value) ? '#' + id(value).slice(0, 8).toUpperCase() : '';

type LogRow = Prisma.audit_logsGetPayload<{ include: { users: { select: { full_name: true } } } }>;

/** Turns raw audit rows into what an administrator reads: who, which record, and the old and new values. */
export async function auditView(db: PrismaService, rows: LogRow[]) {
  const all = rows.map(row => ({ row, before: values(row.before_values), after: values(row.after_values) }));
  const ids = (key: string, entity?: string) => [...new Set(all
    .filter(l => !entity || l.row.entity === entity).map(l => id(l.after[key] ?? l.before[key])).filter(Boolean))];
  const [products, shops, users] = await Promise.all([
    db.products.findMany({ where: { id: { in: [...ids('product_id'), ...ids('id', 'products')] } }, select: { id: true, name: true } }),
    db.providers.findMany({ where: { id: { in: [...ids('provider_id', 'provider_members'), ...ids('id', 'providers')] } }, select: { id: true, name: true } }),
    db.users.findMany({ where: { id: { in: [...ids('user_id'), ...ids('id', 'users')] } }, select: { id: true, full_name: true } }),
  ]);
  const names = new Map([...products, ...shops, ...users.map(u => ({ id: u.id, name: u.full_name }))].map(r => [r.id, r.name]));

  return all.map(({ row, before, after }) => {
    const now = { ...before, ...after };
    const name = (key: string) => names.get(id(now[key])) ?? '';
    const subject = row.entity === 'provider_members' ? [name('user_id'), name('provider_id')].filter(Boolean).join(' · ')
      : row.entity === 'user_roles' ? name('user_id')
      : ['inventories', 'stock_movements', 'order_items', 'quotation_items'].includes(row.entity) ? name('product_id')
      : name('id') || shortCode(now.id);
    const changes = Object.entries(FIELDS)
      .filter(([key]) => (before[key] ?? null) !== (after[key] ?? null))
      .map(([key, [label, format]]) => ({ label, format, before: before[key] ?? null, after: after[key] ?? null }));
    const roles = (v: Values) => Array.isArray(v.roles) ? v.roles as string[] : [];
    for (const role of roles(before).filter(r => !roles(after).includes(r))) changes.push({ label: 'Vai trò', format: 'role', before: role, after: null });
    for (const role of roles(after).filter(r => !roles(before).includes(r))) changes.push({ label: 'Vai trò', format: 'role', before: null, after: role });
    return {
      id: row.id, actor: row.users?.full_name ?? null, kind: KINDS[row.entity] ?? 'other',
      action: row.action, subject, changes, createdAt: row.created_at,
    };
  });
}
