import { Injectable } from '@nestjs/common';
import { Tx } from '../../middleware/transaction.helper';
import { vietnamTime } from '../repair/booking-window';
import { windowText } from '../repair/trips';
import { itemsText, MAX_PER_ROUND, Notice, NoticeMail } from './notice-mail';

/** The notices `notifyNewWork` saves. */
const STAFF_KINDS = ['order_new', 'technician_assigned', 'pickup_requested'];
const OVER = ['completed', 'cancelled', 'returned'];

/** New orders and bookings, at once, to admins and to whoever takes orders at the shop (BR-108). Never to a technician who only repairs. */
@Injectable()
export class StaffMailService extends NoticeMail {
  protected readonly kinds = STAFF_KINDS;
  protected readonly audience = 'cửa hàng và quản trị viên';

  waiting() {
    return this.db.$queryRaw<{ id: string }[]>`
      SELECT u.id FROM users u JOIN notifications n ON n.user_id=u.id
      WHERE n.emailed_at IS NULL AND n.kind=ANY(${STAFF_KINDS}) AND n.created_at>now()-interval '24 hours'
        AND u.status='active' AND u.email_verified_at IS NOT NULL
        AND ('admin'=ANY(u.roles) OR EXISTS (SELECT FROM provider_members m
          WHERE m.user_id=u.id AND m.active AND NOT (m.member_role='staff' AND m.technician_active)))
      GROUP BY u.id ORDER BY min(n.created_at) LIMIT ${MAX_PER_ROUND}`;
  }

  /** No customer names, phones, addresses or amounts: an email can reach the wrong person. */
  protected async write(tx: Tx, userId: string, notices: Notice[]) {
    const ids = { in: notices.map(n => n.ref) };
    const shop = { select: { name: true } };
    const [orders, repairs, user] = await Promise.all([
      tx.orders.findMany({ where: { id: ids, status: { notIn: OVER } },
        select: { id: true, providers: shop, order_items: { select: { quantity: true, product_name: true } } } }),
      tx.repair_orders.findMany({ where: { id: ids, status: { notIn: OVER }, visit_status: 'scheduled' },
        select: { id: true, start_at: true, collect_from: true, provider_members: { select: { providers: shop } } } }),
      tx.users.findUniqueOrThrow({ where: { id: userId }, select: { roles: true } }),
    ]);
    const code = (id: string) => '#' + id.slice(0, 8).toUpperCase();
    const news = notices.flatMap(({ ref }) => {
      const order = orders.find(o => o.id === ref);
      if (order) return [{ subject: 'Có đơn linh kiện mới', tab: 'orders',
        text: `Đơn linh kiện ${code(ref)} tại ${order.providers.name}, gồm ${itemsText(order.order_items)}. Hãy mở đơn để xem và chuẩn bị hàng.` }];
      const repair = repairs.find(r => r.id === ref);
      if (!repair) return [];
      const at = repair.provider_members.providers.name;
      return [repair.collect_from
        ? { subject: 'Lịch lấy máy', tab: 'trips',
          text: `Lịch sửa ${code(ref)} tại ${at}: khách nhờ tới lấy máy từ ${windowText(repair.collect_from)}. Hãy gọi khách xác nhận rồi phân người đi.` }
        : { subject: 'Có lịch sửa máy mới', tab: 'repairs',
          text: `Lịch sửa ${code(ref)} tại ${at}: khách mang máy tới lúc ${vietnamTime(repair.start_at)}.` }];
    });
    if (!news.length) return;
    const latest = news.at(-1)!;
    return {
      heading: new Set(news.map(n => n.subject)).size === 1 ? latest.subject : 'Có đơn và lịch sửa mới', lines: news.map(n => n.text),
      button: 'Mở trang làm việc', path: user.roles.includes('admin') ? '/quan-tri?muc=orders' : '/dieu-hanh?muc=' + latest.tab,
      footer: 'Email tự động cho quản trị viên và nhân viên nhận đơn. Vui lòng không trả lời.',
    };
  }
}
