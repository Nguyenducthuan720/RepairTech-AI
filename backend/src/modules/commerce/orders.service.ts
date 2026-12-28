import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { assertNotOwnShop } from '../../middleware/transaction.helper';
import { InventoryGateway } from '../platform/inventory.gateway';
import { NotificationsService } from '../notifications/notifications.module';
import { CartService, digest, money, Tx } from './cart.service';
import { holdUntil, nextOpening, shopHours, vietnamTime } from '../repair/booking-window';
import { checkoutSummary, lockSubject, settled } from './settlement';
import { CheckoutDto } from './commerce.dto';

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: PrismaService,
    private readonly cart: CartService,
    private readonly gateway: InventoryGateway,
    private readonly notifications: NotificationsService,
  ) {}

  async checkout(customer: string, key: string, dto: CheckoutDto) {
    if (!key || !/^[a-zA-Z0-9_-]{1,128}$/.test(key)) throw new BadRequestException('Thiếu hoặc sai Idempotency-Key');
    const address = { recipient: dto.recipient.trim(), phone: dto.phone, address: dto.address.trim() };
    if (address.recipient.length < 2 || address.address.length < 8) throw new BadRequestException('Kiểm tra thông tin nhận hàng');
    const hash = digest([dto.version, address]);
    const identity = { user_id: customer, operation: 'checkout', request_key: key };
    const result = await this.cart.write(customer, async tx => {
      const prior = await tx.idempotency_keys.findUnique({ where: { user_id_operation_request_key: identity } });
      if (prior) {
        if (prior.request_hash !== hash || !prior.resource_id) throw new ConflictException('Mã yêu cầu đã được sử dụng');
        return { checkoutId: prior.resource_id, replay: true };
      }
      // Lock stock rows in stable SKU order before reading fresh quantities and prices.
      await tx.$queryRaw`SELECT v.product_id FROM inventories v
        JOIN cart_items i ON i.product_id=v.product_id JOIN carts b ON b.id=i.cart_id
        WHERE b.customer_id=${customer}::uuid ORDER BY v.product_id FOR UPDATE OF v`;
      const cart = await this.cart.read(customer, tx);
      if (cart.version !== dto.version || !cart.canCheckout)
        throw new ConflictException('Giỏ hàng, giá hoặc tồn kho đã thay đổi. Vui lòng kiểm tra lại.');
      await assertNotOwnShop(tx, cart.items.map(i => i.providerId), customer);
      const group = await tx.checkout_groups.create({
        data: { customer_id: customer, shipping_address: address },
      });
      const orders = new Map<string, string>();
      const shops = new Map((await tx.providers.findMany({
        where: { id: { in: cart.items.map(i => i.providerId) } },
        select: { id: true, name: true, service_profiles: { select: { opening_hours: true } } },
      })).map(p => {
        const hours = shopHours(p.service_profiles?.opening_hours);
        return [p.id, { name: p.name, hours, expires: holdUntil(group.created_at, hours) }];
      }));
      for (const item of cart.items) {
        let orderId = orders.get(item.providerId);
        if (!orderId) {
          const order = await tx.orders.create({ data: {
            customer_id: customer, provider_id: item.providerId, checkout_group_id: group.id,
          } });
          orderId = order.id;
          orders.set(item.providerId, orderId);
        }
        // The SQL trigger captures catalog data and rejects concurrent price changes.
        const [line] = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO order_items(order_id, provider_id, product_id, quantity, unit_price)
          VALUES (${orderId}::uuid, ${item.providerId}::uuid, ${item.productId}::uuid, ${item.quantity}, ${item.price})
          RETURNING id`;
        await tx.stock_reservations.create({ data: {
          order_item_id: line.id, product_id: item.productId, quantity: item.quantity,
          expires_at: shops.get(item.providerId)!.expires,
        } });
      }
      for (const [providerId, orderId] of orders) {
        const shop = shops.get(providerId)!;
        await this.notifications.notifyShop(providerId, 'order_new',
          `Có đơn linh kiện mới #${orderId.slice(0, 8).toUpperCase()} chờ xác nhận trước ${vietnamTime(shop.expires)}.`, orderId, tx);
        if (!await this.notifications.notifyClosed(customer, shop.name, orderId, shop.hours, shop.expires, tx)) {
          await this.notifications.notify(customer, 'order_created',
            `Đã gửi đơn #${orderId.slice(0, 8).toUpperCase()} tới ${shop.name}. Hàng được giữ cho bạn đến ${vietnamTime(shop.expires)}.`, orderId, tx);
        }
      }
      await tx.payments.create({ data: { checkout_group_id: group.id, method: 'cod', amount: cart.total } });
      await tx.idempotency_keys.create({ data: {
        ...identity, request_hash: hash, resource_id: group.id, response_status: 201,
      } });
      await tx.cart_items.deleteMany({ where: { id: { in: cart.items.map(i => i.id) } } });
      return { checkoutId: group.id, replay: false };
    }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || (error.code === 'P2010' && error.meta?.code === '23514')))
        throw new ConflictException('Giá hoặc tồn kho vừa thay đổi');
      throw error;
    });
    if (!result.replay) this.gateway.inventoryChanged();
    const orders = await this.list(customer, undefined, result.checkoutId);
    return { checkoutId: result.checkoutId, orders };
  }

  async list(customer: string, id?: string, group?: string) {
    const rows = await this.db.orders.findMany({
      where: { customer_id: customer, id, checkout_group_id: group },
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
      include: {
        order_items: { include: {
          stock_reservations: { select: { expires_at: true } },
          product_reviews: { select: { id: true, rating: true, comment: true } },
          products: { select: { image_url: true, categories: { select: { code: true } } } },
        } },
        checkout_groups: { select: checkoutSummary },
      },
    });
    const sellers = await this.db.providers.findMany({
      where: { id: { in: rows.map(o => o.provider_id) } }, select: { id: true, name: true, service_profiles: { select: { opening_hours: true } } },
    });
    const names = new Map(sellers.map(s => [s.id, s.name]));
    const now = new Date();
    const opensAt = new Map(sellers.map(s => {
      const opens = nextOpening(now, shopHours(s.service_profiles?.opening_hours));
      return [s.id, opens > now ? opens : null];
    }));
    return rows.map(o => ({
      id: o.id, checkoutId: o.checkout_group_id, seller: names.get(o.provider_id),
      payment: o.status === 'cancelled' ? null : o.checkout_groups.payments[0] ?? null,
      status: o.status, createdAt: o.created_at, address: o.checkout_groups.shipping_address,
      expiresAt: o.status === 'pending' ? o.order_items[0]?.stock_reservations?.expires_at : null,
      // Set only while the shop is closed and has yet to confirm.
      shopOpensAt: o.status === 'pending' ? opensAt.get(o.provider_id) ?? null : null,
      shippingFee: money(o.shipping_fee),
      total: money(o.order_items.reduce((sum, i) => sum + i.unit_price * BigInt(i.quantity), o.shipping_fee - o.discount)),
      items: o.order_items.map(i => ({
        id: i.id, productId: i.product_id, review: i.product_reviews ?? null,
        name: i.product_name, sku: i.sku, price: money(i.unit_price), quantity: i.quantity,
        imageUrl: i.products.image_url, categoryCode: i.products.categories.code,
      })),
    }));
  }

  async detail(customer: string, id: string) {
    const [order] = await this.list(customer, id);
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
    return order;
  }

  async timeline(customer: string, id: string) {
    await this.detail(customer, id);
    const logs = await this.db.$queryRaw<{ id: string; action: string; before_values: unknown; after_values: unknown; created_at: Date }[]>`
      SELECT id, action, before_values, after_values, created_at
      FROM audit_logs
      WHERE entity = 'orders' AND (after_values->>'id' = ${id} OR before_values->>'id' = ${id})
      ORDER BY created_at ASC`;
    return logs.map(l => ({
      id: l.id, action: l.action, before: l.before_values, after: l.after_values, createdAt: l.created_at,
    }));
  }

  async cancel(customer: string, id: string) {
    await this.cart.write(customer, async tx => {
      const order = await tx.orders.findFirst({ where: { id, customer_id: customer } });
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
      if (order.status === 'cancelled') return;
      await cancelPending(tx, id, order.checkout_group_id);
      await this.notifications.notifyShop(order.provider_id, 'order_cancelled',
        `Khách đã hủy đơn #${id.slice(0, 8).toUpperCase()}. Hàng đang giữ đã trở lại kho.`, id, tx);
    });
    this.gateway.inventoryChanged();
    return this.detail(customer, id);
  }
}

// A signed gateway request cannot be repriced. Invalidate it on partial cancellation.
export async function cancelPending(tx: Tx, id: string, group: string, expected = 'pending') {
  await lockSubject(tx, group);
  const payments = await tx.payments.findMany({ where: { checkout_group_id: group } });
  // Money already collected must be returned in full before the order can close.
  if (payments.some(p => settled.includes(p.status) && p.status !== 'refunded')) {
    throw new ConflictException('Đơn đã thanh toán cần được xử lý hoàn tiền');
  }
  const order = await tx.orders.findUniqueOrThrow({ where: { id } });
  if (order.repair_order_id) {
    const repair = await tx.repair_orders.findUniqueOrThrow({ where: { id: order.repair_order_id } });
    const appt = await tx.appointments.updateMany({
      where: { id: repair.appointment_id, status: 'scheduled' }, data: { status: 'cancelled' },
    });
    if (!appt.count) throw new ConflictException('Cửa hàng đã nhận máy để lắp đặt nên không hủy đơn được');
    await tx.repair_orders.update({ where: { id: repair.id }, data: { status: 'cancelled' } });
    await tx.repair_requests.update({ where: { id: repair.request_id }, data: { status: 'cancelled' } });
  }
  const updated = await tx.orders.updateMany({
    where: { id, checkout_group_id: group, status: expected },
    data: { status: 'cancelled' },
  });
  if (!updated.count) throw new ConflictException('Đơn đã được xử lý hoặc thuộc gói sửa chữa');
  const [due] = await tx.$queryRaw<{ total: bigint | null }[]>`
    SELECT sum(t.total)::bigint AS total FROM order_totals t JOIN orders o ON o.id=t.order_id
    WHERE o.checkout_group_id=${group}::uuid AND o.status <> 'cancelled'`;
  for (const p of payments.filter(p => ['unpaid', 'pending'].includes(p.status))) {
    await tx.payments.update({ where: { id: p.id },
      data: due.total === null || p.method !== 'cod' ? { status: 'expired' } : { amount: due.total } });
  }
}
