import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException,
} from '@nestjs/common';
import { SHOP_ADDRESS, shopAddress } from '../../middleware/shop-address';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { assertProviderMember, mapDbError, withActor } from '../../middleware/transaction.helper';
import { NotificationsService } from '../notifications/notifications.module';
import { AttemptLimiter } from '../auth/attempt-limiter';
import { cleanSerial } from '../repair/repair.service';
import type { ClaimStatus, IssuedWarrantiesQuery, ResolveWarrantyDto } from './after-sales.dto';

// Accepting again moves the promised date (BR-068).
const CLAIM_STEPS: Record<string, string[]> = {
  pending: ['accepted', 'rejected'], accepted: ['accepted', 'ready', 'resolved'], ready: ['resolved'],
};
const CLAIM_TEXT: Record<ClaimStatus, string> = {
  accepted: 'đã được tiếp nhận', ready: 'đã xong, mời bạn nhận lại', rejected: 'bị từ chối', resolved: 'đã xử lý xong',
};
const OUTCOME_TEXT = { repaired: 'Đã sửa', replaced: 'Đổi mới', refunded: 'Hoàn tiền', no_fault: 'Kiểm tra không có lỗi' };
const PAGE = 20;
const samePhone = (value: Prisma.Sql, phone: string) => Prisma.sql`right(regexp_replace(${value}, '\\D', '', 'g'), 9)=${phone}`;
const EXPIRING_DAYS = 30;

export const warrantyCode = (id: string) => 'BH-' + id.slice(0, 8).toUpperCase();
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
// Date rolls 31 February over to March.
const realDay = (text: string) => !Number.isNaN(Date.parse(text)) && day(new Date(text)) === text;
const todayInVietnam = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const DISPUTE_STEPS: Record<string, string[]> = {
  open: ['investigating', 'resolved', 'closed'], investigating: ['resolved', 'closed'],
};

/** `by` is missing on steps written before administrators could answer. */
interface ClaimStep { status: string; note: string; due_on: string | null; created_at: string; by?: 'shop' | 'admin' }
const stepsOf = (events: Prisma.JsonValue) => (events as unknown as ClaimStep[])
  .map(e => ({ status: e.status, note: e.note, dueOn: e.due_on, at: e.created_at, by: e.by ?? 'shop' }));

@Injectable()
export class AfterSalesService {
  private readonly failedLookups = new AttemptLimiter(10, 15 * 60_000);
  // A phone number alone can be guessed in bulk, so these searches also share one allowance (BR-075).
  private readonly phoneLookups = new AttemptLimiter(300, 15 * 60_000);

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async people(ids: string[]) {
    const rows = await this.db.users.findMany({
      where: { id: { in: [...new Set(ids)] } }, select: { id: true, full_name: true, email: true, phone: true },
    });
    return new Map(rows.map(u => [u.id, u]));
  }

  async listWarranties(customerId: string) {
    const rows = await this.db.warranties.findMany({
      where: { customer_id: customerId },
      include: {
        claims: { orderBy: { created_at: 'desc' } },
        order_items: { select: { product_id: true, product_name: true, sku: true, provider_id: true } },
        repair_orders: { select: { provider_id: true, repair_requests: { select: { device_description: true } } } },
      },
      orderBy: { starts_at: 'desc' },
    });
    const providerOf = (w: typeof rows[number]) => (w.order_items ?? w.repair_orders)!.provider_id;
    const shops = new Map((await this.db.providers.findMany({
      where: { id: { in: [...new Set(rows.map(providerOf))] } }, select: { id: true, name: true, address_line: true, city: true },
    })).map(p => [p.id, { name: p.name, address: shopAddress(p) }]));
    const now = new Date();
    return rows.map(w => ({
      id: w.id, code: warrantyCode(w.id), orderItemId: w.order_item_id, repairOrderId: w.repair_order_id,
      productId: w.order_items?.product_id ?? null, sku: w.order_items?.sku ?? null,
      subject: w.order_items?.product_name ?? w.repair_orders?.repair_requests.device_description ?? '',
      shop: shops.get(providerOf(w)),
      terms: w.terms, startsAt: w.starts_at, endsAt: w.ends_at,
      active: now >= w.starts_at && now < w.ends_at,
      requests: w.claims.map(r => ({
        id: r.id, description: r.description, status: r.status,
        resolution: r.resolution, createdAt: r.created_at, dueOn: day(r.due_on), outcome: r.outcome,
        steps: stepsOf(r.events),
      })),
    }));
  }

  /** Every certificate a shop has issued, for the counter to look up. */
  async issuedWarranties(userId: string, providerId: string, query: IssuedWarrantiesQuery) {
    await assertProviderMember(this.db, providerId, userId);
    return this.searchIssued(query, Prisma.sql`p.id=${providerId}::uuid`);
  }

  /** The same search over every shop, for administrators (BR-090). */
  allWarranties(query: IssuedWarrantiesQuery) {
    return this.searchIssued(query, Prisma.sql`true`);
  }

  private async searchIssued(query: IssuedWarrantiesQuery, scope: Prisma.Sql) {
    const term = query.q?.trim().toLowerCase().replace(/^#?(bh-)?/, '') ?? '';
    const state = { active: Prisma.sql`AND r.ends_at > now()`, expired: Prisma.sql`AND r.ends_at <= now()`,
      expiring: Prisma.sql`AND r.ends_at > now() AND r.ends_at <= now() + make_interval(days => ${EXPIRING_DAYS}::int)` };
    const issued = Prisma.sql`
      SELECT w.id, w.starts_at, w.ends_at, w.terms, w.serial_number, coalesce(i.product_name, q.device_description) AS subject, i.sku,
        u.full_name, coalesce(u.phone, g.shipping_address->>'phone') AS phone, p.name AS shop,
        (SELECT count(*)::int FROM claims c WHERE c.warranty_id=w.id) AS claims
      FROM warranties w JOIN users u ON u.id=w.customer_id
      LEFT JOIN order_items i ON i.id=w.order_item_id
      LEFT JOIN orders o ON o.id=i.order_id LEFT JOIN checkout_groups g ON g.id=o.checkout_group_id
      LEFT JOIN repair_orders s ON s.id=w.repair_order_id LEFT JOIN repair_requests q ON q.id=s.request_id
      JOIN providers p ON p.id=coalesce(i.provider_id, s.provider_id)
      WHERE ${scope}`;
    const match = term ? Prisma.sql`AND (starts_with(r.id::text, ${term})
      OR position(${term} IN lower(concat_ws(' ', r.subject, r.sku, r.serial_number, r.full_name, r.phone, r.shop))) > 0)` : Prisma.empty;
    const [rows, [counts]] = await Promise.all([
      this.db.$queryRaw<{
        id: string; starts_at: Date; ends_at: Date; terms: string; subject: string; sku: string | null; serial_number: string | null;
        full_name: string; phone: string | null; shop: string; claims: number; total: number;
      }[]>`SELECT r.*, count(*) OVER ()::int AS total FROM (${issued}) r
        WHERE true ${match} ${query.state ? state[query.state] : Prisma.empty}
        ORDER BY r.starts_at DESC, r.id LIMIT ${PAGE} OFFSET ${(query.page - 1) * PAGE}`,
      this.db.$queryRaw<{ all: number; active: number; expiring: number; expired: number }[]>`
        SELECT count(*)::int AS "all", count(*) FILTER (WHERE true ${state.active})::int AS active,
          count(*) FILTER (WHERE true ${state.expiring})::int AS expiring, count(*) FILTER (WHERE true ${state.expired})::int AS expired
        FROM (${issued}) r`,
    ]);
    const now = new Date();
    return {
      counts, total: rows[0]?.total ?? 0, page: query.page, pageSize: PAGE,
      items: rows.map(r => ({
        id: r.id, code: warrantyCode(r.id), subject: r.subject, sku: r.sku, serialNumber: r.serial_number, terms: r.terms, startsAt: r.starts_at, endsAt: r.ends_at,
        active: r.ends_at > now, customerName: r.full_name, customerPhone: r.phone, shopName: r.shop, claims: r.claims,
      })),
    };
  }

  /** The account's phone, or the one on the delivery address. */
  private ownedBy(phone: string) {
    return Prisma.sql`(${samePhone(Prisma.sql`u.phone`, phone)} OR EXISTS (
      SELECT FROM orders o JOIN checkout_groups g ON g.id=o.checkout_group_id
      WHERE (o.id=i.order_id OR o.repair_order_id=s.id) AND ${samePhone(Prisma.sql`g.shipping_address->>'phone'`, phone)}))`;
  }

  private async findWarranties(match: Prisma.Sql) {
    const rows = await this.db.$queryRaw<{
      id: string; repair: boolean; subject: string; terms: string; starts_at: Date; ends_at: Date; shop: string; address: string;
      claim: string | null; due_on: Date | null;
    }[]>`SELECT w.id, w.repair_order_id IS NOT NULL AS repair, coalesce(i.product_name, q.device_description) AS subject,
        w.terms, w.starts_at, w.ends_at, p.name AS shop, ${SHOP_ADDRESS} AS address, c.status AS claim, c.due_on
      FROM warranties w JOIN users u ON u.id=w.customer_id
      LEFT JOIN order_items i ON i.id=w.order_item_id
      LEFT JOIN repair_orders s ON s.id=w.repair_order_id LEFT JOIN repair_requests q ON q.id=s.request_id
      JOIN providers p ON p.id=coalesce(i.provider_id, s.provider_id)
      LEFT JOIN LATERAL (SELECT status, due_on FROM claims WHERE warranty_id=w.id ORDER BY created_at DESC LIMIT 1) c ON true
      WHERE ${match}
      ORDER BY w.ends_at DESC, w.id LIMIT 50`;
    return rows.map(w => ({
      type: 'warranty', code: warrantyCode(w.id), kind: w.repair ? 'repair' : 'part', subject: w.subject, terms: w.terms,
      startsAt: w.starts_at, endsAt: w.ends_at, active: w.ends_at > new Date(), shop: { name: w.shop, address: w.address },
      claim: w.claim ? { status: w.claim, dueOn: day(w.due_on) } : null,
    }));
  }

  /** The phone alone lists certificates only, with the code masked and the terms left out (BR-075). */
  warrantiesByPhone(rawPhone: string) {
    const phone = rawPhone.replace(/\D/g, '').slice(-9);
    return this.openLookup('only:' + phone, this.ownedBy(phone),
      'Số điện thoại này chưa có phiếu bảo hành. Phiếu được cấp khi hàng giao thành công hoặc khi máy sửa xong. Nếu đơn đang xử lý, hãy nhập thêm mã đơn hoặc đăng nhập và mở mục Đơn hàng để xem.');
  }

  /** Same limits and the same masked answer as a search by phone. */
  warrantiesBySerial(rawSerial: string) {
    const serial = cleanSerial(rawSerial)!;
    return this.openLookup('serial:' + serial, Prisma.sql`w.serial_number=${serial}`,
      'Không có phiếu bảo hành nào với số sê-ri này. Hãy kiểm tra lại số hoặc tra bằng số điện thoại mua hàng.');
  }

  async setSerial(userId: string, providerId: string, warrantyId: string, serialNumber: string) {
    return withActor(this.db, userId, async tx => {
      await assertProviderMember(tx, providerId, userId);
      const changed = await tx.warranties.updateMany({
        where: { id: warrantyId, OR: [{ order_items: { provider_id: providerId } }, { repair_orders: { provider_id: providerId } }] },
        data: { serial_number: cleanSerial(serialNumber) },
      });
      if (!changed.count) throw new NotFoundException('Không tìm thấy phiếu bảo hành của cửa hàng này');
      return { id: warrantyId, serialNumber: cleanSerial(serialNumber) };
    });
  }

  async setSerialAsAdmin(actorId: string, warrantyId: string, serialNumber: string) {
    return withActor(this.db, actorId, async tx => {
      const serial = cleanSerial(serialNumber);
      const changed = await tx.warranties.updateMany({ where: { id: warrantyId }, data: { serial_number: serial } });
      if (!changed.count) throw new NotFoundException('Không tìm thấy phiếu bảo hành');
      return { id: warrantyId, serialNumber: serial };
    });
  }

  private async openLookup(key: string, match: Prisma.Sql, missing: string) {
    if (this.failedLookups.blocked(key)) throw new HttpException('Bạn đã tra sai nhiều lần. Hãy thử lại sau 15 phút.', 429);
    if (this.phoneLookups.blocked('all')) {
      throw new HttpException('Đang có nhiều lượt tra cứu. Hãy nhập thêm mã phiếu hoặc thử lại sau 15 phút.', 429);
    }
    this.failedLookups.add(key);
    this.phoneLookups.add('all');
    const found = await this.findWarranties(match);
    if (!found.length) throw new NotFoundException(missing);
    this.failedLookups.clear(key);
    return found.map(({ terms: _, code, ...w }) => ({ ...w, code: code.slice(0, 7) + '••••' }));
  }

  /** Works without an account, so it needs both the code and the phone and returns nothing personal (BR-069). */
  async lookup(rawCode: string, rawPhone: string) {
    const [, kind, prefix] = rawCode.trim().toLowerCase().match(/^#?(?:(bh|dh|sc)-)?([0-9a-f]{8})$/)!;
    const phone = rawPhone.replace(/\D/g, '').slice(-9);
    const keys = ['code:' + prefix, 'phone:' + phone];
    if (keys.some(key => this.failedLookups.blocked(key))) {
      throw new HttpException('Bạn đã tra sai nhiều lần. Hãy thử lại sau 15 phút.', 429);
    }
    // Count first so that parallel guesses cannot slip through.
    keys.forEach(key => this.failedLookups.add(key));
    const range = Prisma.sql`BETWEEN ${prefix + '-0000-0000-0000-000000000000'}::uuid AND ${prefix + '-ffff-ffff-ffff-ffffffffffff'}::uuid`;
    const same = (value: Prisma.Sql) => samePhone(value, phone);
    const found: object[] = [];
    if (!kind || kind === 'bh') {
      found.push(...await this.findWarranties(Prisma.sql`w.id ${range} AND ${this.ownedBy(phone)}`));
    }
    if (!kind || kind === 'dh') {
      const rows = await this.db.$queryRaw<{ id: string; status: string; created_at: Date; shop: string; address: string; items: string[] }[]>`
        SELECT o.id, o.status, o.created_at, p.name AS shop, ${SHOP_ADDRESS} AS address,
          ARRAY(SELECT product_name || ' × ' || quantity FROM order_items WHERE order_id=o.id ORDER BY product_name) AS items
        FROM orders o JOIN checkout_groups g ON g.id=o.checkout_group_id JOIN users u ON u.id=o.customer_id
        JOIN providers p ON p.id=o.provider_id
        WHERE o.id ${range} AND (${same(Prisma.sql`u.phone`)} OR ${same(Prisma.sql`g.shipping_address->>'phone'`)})`;
      found.push(...rows.map(o => ({
        type: 'order', code: 'DH-' + o.id.slice(0, 8).toUpperCase(), status: o.status, createdAt: o.created_at,
        items: o.items, shop: { name: o.shop, address: o.address },
      })));
    }
    if (!kind || kind === 'sc') {
      const rows = await this.db.$queryRaw<{ id: string; status: string; created_at: Date; shop: string; address: string; device: string }[]>`
        SELECT s.id, s.status, s.created_at, p.name AS shop, ${SHOP_ADDRESS} AS address, q.device_description AS device
        FROM repair_orders s JOIN repair_requests q ON q.id=s.request_id JOIN users u ON u.id=s.customer_id
        JOIN providers p ON p.id=s.provider_id WHERE s.id ${range} AND ${same(Prisma.sql`u.phone`)}`;
      found.push(...rows.map(s => ({
        type: 'repair', code: 'SC-' + s.id.slice(0, 8).toUpperCase(), status: s.status, createdAt: s.created_at,
        subject: s.device, shop: { name: s.shop, address: s.address },
      })));
    }
    if (!found.length) throw new NotFoundException('Không tìm thấy. Hãy kiểm tra lại mã và số điện thoại đã dùng khi đặt.');
    keys.forEach(key => this.failedLookups.clear(key));
    return found;
  }

  async createWarrantyRequest(customerId: string, warrantyId: string, description: string) {
    return withActor(this.db, customerId, async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${warrantyId}, 0))`;
      const warranty = await tx.warranties.findFirst({
        where: { id: warrantyId, customer_id: customerId },
        include: {
          order_items: { select: { provider_id: true, product_name: true, orders: { select: { status: true } } } }, repair_orders: { select: { provider_id: true } },
          claims: { where: { status: { in: ['pending', 'accepted', 'ready'] } }, select: { id: true } },
        },
      });
      if (!warranty) throw new NotFoundException('Không tìm thấy phiếu bảo hành');
      if (warranty.order_items && warranty.order_items.orders.status !== 'completed') throw new ConflictException('Sản phẩm này đang trả hàng nên không gửi yêu cầu bảo hành được');
      if (warranty.claims.length) throw new ConflictException('Phiếu này đang có yêu cầu bảo hành chưa xử lý xong');
      const created = await tx.claims.create({
        data: { kind: 'warranty', status: 'pending', warranty_id: warrantyId, customer_id: customerId, description: description.trim() },
      });
      await this.notifications.notifyShop((warranty.order_items ?? warranty.repair_orders)!.provider_id, 'warranty_requested',
        `Khách yêu cầu bảo hành ${warranty.order_items?.product_name ?? 'máy đã sửa'}: ${created.description.slice(0, 200)}`,
        created.id, tx);
      return {
        id: created.id, warrantyId: created.warranty_id,
        description: created.description, status: created.status, createdAt: created.created_at,
      };
    }).catch(e => mapDbError(e, 'Phiếu bảo hành không còn hiệu lực'));
  }

  async listWarrantyRequests(userId: string, roles: string[]) {
    const isAdmin = roles.includes('admin');
    const providerIds = (await this.db.provider_members.findMany({
      where: { user_id: userId, active: true },
      select: { provider_id: true },
    })).map(m => m.provider_id);

    const rows = await this.db.claims.findMany({
      where: isAdmin
        ? { kind: 'warranty' }
        : {
            kind: 'warranty',
            OR: [
              { customer_id: userId },
              ...(providerIds.length
                ? [
                    { warranties: { order_items: { provider_id: { in: providerIds } } } },
                    { warranties: { repair_orders: { provider_id: { in: providerIds } } } },
                  ]
                : []),
            ],
          },
      include: { warranties: { include: {
        _count: { select: { claims: true } },
        order_items: { select: { provider_id: true, order_id: true, product_name: true, sku: true } },
        repair_orders: { select: { provider_id: true, repair_requests: { select: { device_description: true } } } },
      } } },
      orderBy: { created_at: 'desc' },
    });
    const people = await this.people(rows.map(r => r.customer_id));
    const shops = isAdmin ? new Map((await this.db.providers.findMany({ select: { id: true, name: true } })).map(p => [p.id, p.name])) : undefined;
    const today = todayInVietnam();
    return rows.flatMap(({ warranties: w, ...r }) => w ? [{
      id: r.id, warrantyId: w.id, warrantyCode: warrantyCode(w.id), customerId: r.customer_id,
      ...(shops ? { shopName: shops.get((w.order_items ?? w.repair_orders)?.provider_id ?? '') } : {}),
      dueOn: day(r.due_on), outcome: r.outcome,
      late: r.status === 'accepted' ? Boolean(r.due_on && day(r.due_on)! < today)
        : r.status === 'pending' && Date.now() - r.created_at.getTime() > 2 * 86400_000,
      steps: stepsOf(r.events),
      providerId: w.order_items?.provider_id ?? w.repair_orders?.provider_id ?? null,
      subject: w.order_items?.product_name ?? w.repair_orders?.repair_requests.device_description ?? '',
      orderId: w.order_items?.order_id ?? null, repairOrderId: w.repair_order_id,
      // What the person approving has to check on the certificate.
      startsAt: w.starts_at, endsAt: w.ends_at, terms: w.terms, serialNumber: w.serial_number, otherClaims: w._count.claims - 1,
      customerName: people.get(r.customer_id)?.full_name ?? '', customerPhone: people.get(r.customer_id)?.phone ?? null,
      description: r.description, status: r.status, resolution: r.resolution, createdAt: r.created_at,
    }] : []);
  }

  /** Approving or refusing belongs to the shop's managers and to administrators; a clerk does the steps after that (BR-090). */
  private async claimHandler(tx: Prisma.TransactionClient, actorId: string, providerId: string, claim: { status: string; customer_id: string }) {
    if (claim.customer_id === actorId) throw new ForbiddenException('Bạn không thể tự xử lý yêu cầu bảo hành của mình');
    const member = await tx.provider_members.findFirst({ where: { provider_id: providerId, user_id: actorId, active: true }, select: { member_role: true } });
    if (member && (claim.status !== 'pending' || member.member_role !== 'staff')) return 'shop' as const;
    if (await tx.users.count({ where: { id: actorId, status: 'active', roles: { has: 'admin' } } })) return 'admin' as const;
    throw new ForbiddenException(member ? 'Quản lý cửa hàng là người duyệt yêu cầu bảo hành' : 'Không thuộc đơn vị cung cấp này');
  }

  async resolveWarrantyRequest(
    actorId: string,
    id: string,
    { status, resolution, dueOn, outcome }: ResolveWarrantyDto,
  ) {
    return withActor(this.db, actorId, async tx => {
      await tx.$queryRaw`SELECT id FROM claims WHERE id=${id}::uuid FOR UPDATE`;
      const req = await tx.claims.findUnique({
        where: { id, kind: 'warranty' },
        include: { warranties: { include: { order_items: true, repair_orders: true } } },
      });
      if (!req?.warranties) throw new NotFoundException('Không tìm thấy yêu cầu bảo hành');
      const providerId = req.warranties.order_items?.provider_id ?? req.warranties.repair_orders?.provider_id;
      if (!providerId) throw new ForbiddenException('Không xác định được đơn vị bảo hành');
      const by = await this.claimHandler(tx, actorId, providerId, req);
      if (!CLAIM_STEPS[req.status]?.includes(status)) {
        throw new ConflictException(req.status === 'pending' ? 'Cần tiếp nhận yêu cầu trước khi ghi đã xử lý xong'
          : ['accepted', 'ready'].includes(req.status) ? 'Yêu cầu đã được tiếp nhận, chỉ còn bước ghi kết quả xử lý'
            : 'Yêu cầu bảo hành này đã khép lại');
      }
      if (!resolution?.trim()) throw new BadRequestException('Cần ghi nội dung trả lời khách');
      if (dueOn && (status !== 'accepted' || !realDay(dueOn) || dueOn < todayInVietnam())) {
        throw new BadRequestException('Ngày hẹn trả phải từ hôm nay trở đi và chỉ ghi khi tiếp nhận');
      }
      if (req.status === 'accepted' && status === 'accepted' && !dueOn) throw new BadRequestException('Cần chọn ngày hẹn trả mới');
      const done = status === 'ready' || status === 'resolved';
      const result = done ? outcome ?? req.outcome : null;
      if (done && !result) throw new BadRequestException('Cần chọn kết quả: đã sửa, đổi mới, hoàn tiền hoặc không có lỗi');
      const due = dueOn ? new Date(dueOn) : undefined;
      const updated = await tx.claims.update({ where: { id }, data: {
        status, resolution: resolution.trim(), outcome: result, ...(due ? { due_on: due } : {}),
        events: [...req.events as Prisma.JsonArray, { status, note: resolution.trim(), due_on: dueOn ?? null, created_at: new Date().toISOString(), by }],
      } });
      await this.notifications.notify(
        req.customer_id, 'warranty_updated',
        `Yêu cầu bảo hành ${warrantyCode(req.warranties.id)} ${req.status === status ? 'được dời ngày hẹn' : CLAIM_TEXT[status]}.`
          + (result ? ` Kết quả: ${OUTCOME_TEXT[result as keyof typeof OUTCOME_TEXT]}.` : '')
          + (dueOn ? ` Hẹn trả ngày ${dueOn.split('-').reverse().join('/')}.` : '') + ` ${updated.resolution}`,
        updated.id, tx,
      );
      if (by === 'admin') {
        await this.notifications.notifyShop(providerId, 'warranty_by_admin',
          `Quản trị viên đã cập nhật yêu cầu bảo hành ${warrantyCode(req.warranties.id)}: ${req.status === status ? 'dời ngày hẹn' : CLAIM_TEXT[status]}. ${updated.resolution}`,
          updated.id, tx, { actorId });
      }
      return { id: updated.id, status: updated.status, resolution: updated.resolution, dueOn: day(updated.due_on), outcome: updated.outcome };
    });
  }

  async createReview(
    customerId: string,
    input: { orderItemId?: string; repairOrderId?: string; rating: number; comment?: string },
  ) {
    if (Boolean(input.orderItemId) === Boolean(input.repairOrderId)) {
      throw new BadRequestException('Phải chọn đúng một trong hai: orderItemId hoặc repairOrderId');
    }
    return withActor(this.db, customerId, async tx => {
      const review = await tx.reviews.create({
        data: {
          customer_id: customerId, order_item_id: input.orderItemId ?? null, repair_order_id: input.repairOrderId ?? null,
          rating: input.rating, comment: input.comment?.trim() ?? null,
        },
      });
      return {
        id: review.id,
        ...(input.orderItemId ? { kind: 'product', orderItemId: review.order_item_id } : { kind: 'service', repairOrderId: review.repair_order_id }),
        rating: review.rating, comment: review.comment, createdAt: review.created_at,
      };
    }).catch(e => mapDbError(e, 'Chỉ được đánh giá một lần sau khi giao dịch hoàn tất'));
  }

  async updateReview(customerId: string, kind: string, id: string, rating: number, comment?: string) {
    if (kind !== 'product' && kind !== 'service') {
      throw new BadRequestException('Loại đánh giá chỉ chấp nhận product hoặc service');
    }
    return withActor(this.db, customerId, async tx => {
      const existing = await tx.reviews.findFirst({
        where: { id, customer_id: customerId, ...(kind === 'product' ? { order_item_id: { not: null } } : { repair_order_id: { not: null } }) },
      });
      if (!existing) throw new NotFoundException(`Không tìm thấy đánh giá ${kind === 'product' ? 'sản phẩm' : 'dịch vụ'}`);
      const updated = await tx.reviews.update({
        where: { id }, data: { rating, comment: comment?.trim() ?? existing.comment },
      });
      return { id: updated.id, kind, rating: updated.rating, comment: updated.comment };
    });
  }

  productReviews(productId: string) {
    return this.reviewsOf({ order_items: { product_id: productId } });
  }

  providerReviews(providerId: string) {
    return this.reviewsOf({ repair_orders: { provider_id: providerId } });
  }

  private async reviewsOf(where: Prisma.reviewsWhereInput) {
    const rows = await this.db.reviews.findMany({
      where,
      include: { users: { select: { full_name: true } } },
      orderBy: { created_at: 'desc' },
    });
    const avg = rows.length ? Number((rows.reduce((s, r) => s + r.rating, 0) / rows.length).toFixed(2)) : null;
    return {
      count: rows.length, averageRating: avg,
      items: rows.map(r => ({
        id: r.id, customerName: r.users.full_name, rating: r.rating,
        comment: r.comment, createdAt: r.created_at,
      })),
    };
  }

  async createDispute(
    customerId: string,
    input: { orderId?: string; repairOrderId?: string; description: string },
  ) {
    if (Boolean(input.orderId) === Boolean(input.repairOrderId)) {
      throw new BadRequestException('Phải chọn đúng một trong hai: orderId hoặc repairOrderId');
    }
    return withActor(this.db, customerId, async tx => {
      const subject = (input.orderId ?? input.repairOrderId)!;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${subject}, 0))`;
      let shop = { providerId: '', technicianId: undefined as string | undefined };
      if (input.orderId) {
        const order = await tx.orders.findFirst({ where: { id: input.orderId, customer_id: customerId } });
        if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
        if (['pending', 'cancelled'].includes(order.status)) throw new ConflictException('Cửa hàng chưa nhận đơn này nên chưa thể khiếu nại');
        shop.providerId = order.provider_id;
      } else if (input.repairOrderId) {
        const ro = await tx.repair_orders.findFirst({
          where: { id: input.repairOrderId, customer_id: customerId },
        });
        if (!ro) throw new NotFoundException('Không tìm thấy đơn sửa chữa');
        if (['scheduled', 'cancelled'].includes(ro.status)) throw new ConflictException('Cửa hàng chưa nhận máy nên chưa thể khiếu nại');
        shop = { providerId: ro.provider_id, technicianId: ro.technician_user_id };
      }
      const open = await tx.claims.findFirst({ where: {
        kind: 'dispute', ...(input.orderId ? { order_id: input.orderId } : { repair_order_id: input.repairOrderId }), status: { in: ['open', 'investigating'] },
      } });
      if (open) throw new ConflictException('Đơn này đang có khiếu nại chờ xử lý');
      const created = await tx.claims.create({
        data: {
          kind: 'dispute',
          customer_id: customerId,
          order_id: input.orderId ?? null,
          repair_order_id: input.repairOrderId ?? null,
          description: input.description.trim(),
          status: 'open',
        },
      });
      const about = `đơn ${input.orderId ? 'linh kiện' : 'sửa'} #${subject.slice(0, 8).toUpperCase()}`;
      await this.notifications.notifyAdmins('dispute_opened', `Khiếu nại mới về ${about}.`, created.id, tx);
      await this.notifications.notifyShop(shop.providerId, 'dispute_opened',
        `Khách khiếu nại ${about}: ${created.description.slice(0, 300)} RepairTech sẽ liên hệ để xác minh.`,
        created.id, tx, { technicianId: shop.technicianId });
      return {
        id: created.id, orderId: created.order_id, repairOrderId: created.repair_order_id,
        description: created.description, status: created.status, createdAt: created.created_at,
      };
    });
  }

  async listDisputes(userId: string, roles: string[]) {
    const isAdmin = roles.includes('admin');
    const rows = await this.db.claims.findMany({
      where: { kind: 'dispute', ...(isAdmin ? {} : { customer_id: userId }) },
      orderBy: { created_at: 'desc' },
    });
    const people = isAdmin ? await this.people(rows.map(d => d.customer_id)) : undefined;
    return rows.map(d => ({
      ...(people ? { customerName: people.get(d.customer_id)?.full_name, customerEmail: people.get(d.customer_id)?.email } : {}),
      id: d.id, customerId: d.customer_id, orderId: d.order_id, repairOrderId: d.repair_order_id,
      description: d.description, status: d.status, resolution: d.resolution, createdAt: d.created_at,
    }));
  }

  async resolveDispute(
    adminId: string,
    id: string,
    status: 'investigating' | 'resolved' | 'closed',
    resolution?: string,
  ) {
    return withActor(this.db, adminId, async tx => {
      await tx.$queryRaw`SELECT id FROM claims WHERE id=${id}::uuid FOR UPDATE`;
      const existing = await tx.claims.findUnique({
        where: { id, kind: 'dispute' }, include: { orders: { select: { provider_id: true } }, repair_orders: { select: { provider_id: true } } },
      });
      if (!existing) throw new NotFoundException('Không tìm thấy khiếu nại');
      if (!DISPUTE_STEPS[existing.status]?.includes(status)) {
        throw new ConflictException(existing.status === 'investigating' ? 'Khiếu nại đang được xác minh, hãy ghi kết quả giải quyết'
          : 'Khiếu nại này đã khép lại, không sửa kết quả được');
      }
      if (!resolution?.trim()) throw new BadRequestException('Cần ghi nội dung xử lý để báo cho khách');
      const updated = await tx.claims.update({ where: { id }, data: { status, resolution: resolution.trim() } });
      await this.notifications.notify(
        existing.customer_id, 'dispute_updated',
        `Khiếu nại của bạn ${{ investigating: 'đang được xác minh', resolved: 'đã được giải quyết', closed: 'đã đóng' }[status]}. ${updated.resolution}`,
        updated.id, tx,
      );
      if (status !== 'investigating') await this.notifications.notifyShop(
        (existing.orders ?? existing.repair_orders)!.provider_id, 'dispute_updated',
        `RepairTech đã khép lại khiếu nại của khách. Kết quả: ${updated.resolution}`, updated.id, tx);
      return { id: updated.id, status: updated.status, resolution: updated.resolution };
    });
  }
}
