import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { linesTotal } from '../../middleware/lines';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, mapDbError, withActor } from '../../middleware/transaction.helper';
import { confirmHeld, lockSubject, settleableOrders, settled, recordCash } from '../commerce/settlement';
import { digest } from '../commerce/cart.service';
import { NotificationsService } from '../notifications/notifications.module';
import { issueRepairWarranty } from '../repair/repair.service';
import { VnpaySandboxService } from './vnpay.service';

export interface InitiatePaymentInput {
  checkoutGroupId?: string;
  repairOrderId?: string;
  method: 'cod' | 'cash' | 'vnpay_sandbox';
}

// Cash changes hands at delivery, so it can still be recorded when the customer returns the goods later.
const handedOver = ['delivered', 'completed', 'return_requested', 'returned'];

@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly vnpay: VnpaySandboxService,
    private readonly notifications: NotificationsService,
  ) {}

  async initiate(customerId: string, key: string | undefined, input: InitiatePaymentInput, ip: string) {
    if (Boolean(input.checkoutGroupId) === Boolean(input.repairOrderId)) {
      throw new BadRequestException('Phải chọn đúng một trong hai: checkoutGroupId hoặc repairOrderId');
    }
    if ((input.checkoutGroupId && input.method === 'cash') || (input.repairOrderId && input.method === 'cod')) {
      throw new BadRequestException('Phương thức không phù hợp với loại đơn');
    }
    const idempotencyKey = key?.trim();
    if (idempotencyKey && !/^[a-zA-Z0-9_-]{1,128}$/.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key không hợp lệ');
    }
    const reqHash = digest([input.checkoutGroupId ?? null, input.repairOrderId ?? null, input.method]);

    const result = await withActor(this.db, customerId, async tx => {
      // Build the URL before commit so missing gateway configuration rolls back a switch.
      const response = (payment: import('@prisma/client').payments, replay: boolean) => ({
        payment, replay,
        paymentUrl: payment.method === 'vnpay_sandbox' && payment.status === 'pending'
          ? this.vnpay.paymentUrl(payment.id, asMoney(payment.amount)!, ip || '127.0.0.1') : null,
      });
      await lockSubject(tx, input.checkoutGroupId, input.repairOrderId);
      if (idempotencyKey) {
        const prior = await tx.idempotency_keys.findUnique({
          where: { user_id_operation_request_key: { user_id: customerId, operation: 'payment', request_key: idempotencyKey } },
        });
        if (prior) {
          if (prior.request_hash !== reqHash || !prior.resource_id) {
            throw new ConflictException('Idempotency-Key đã được dùng cho yêu cầu thanh toán khác');
          }
          const existing = await tx.payments.findUniqueOrThrow({ where: { id: prior.resource_id } });
          return response(existing, true);
        }
      }

      let amount = 0n;
      if (input.checkoutGroupId) {
        const group = await tx.checkout_groups.findFirst({
          where: { id: input.checkoutGroupId, customer_id: customerId },
        });
        if (!group) throw new NotFoundException('Không tìm thấy nhóm đơn hàng');
        const [due] = await tx.$queryRaw<{ total: bigint | null }[]>`
          SELECT sum(t.total)::bigint AS total FROM order_totals t JOIN orders o ON o.id=t.order_id
          WHERE o.checkout_group_id=${input.checkoutGroupId}::uuid AND o.status <> 'cancelled'`;
        if (due.total === null || due.total <= 0n) throw new ConflictException('Không có khoản cần thanh toán');
        if (!await settleableOrders(tx, group.id)) throw new ConflictException('Giữ hàng đã hết hạn');
        amount = due.total;
      } else if (input.repairOrderId) {
        const ro = await tx.repair_orders.findFirst({
          where: { id: input.repairOrderId, customer_id: customerId },
        });
        if (!ro) throw new NotFoundException('Không tìm thấy đơn sửa chữa');
        if (ro.status !== 'awaiting_settlement') throw new ConflictException('Đơn sửa chữa chưa sẵn sàng thanh toán');
        amount = linesTotal(ro.items);
        if (amount <= 0n) throw new ConflictException('Đơn sửa chữa không có khoản cần thanh toán');
      }

      const scope = input.checkoutGroupId ? { checkout_group_id: input.checkoutGroupId } : { repair_order_id: input.repairOrderId };
      const current = await tx.payments.findFirst({ where: { ...scope, status: { in: [...settled, 'pending', 'unpaid'] } } });
      if (current?.taken_at) throw new ConflictException('Bạn đã trả tiền mặt cho nhân viên. Cửa hàng đang xác nhận.');
      if (current && settled.includes(current.status)) throw new ConflictException('Giao dịch này đã được thanh toán');
      const reuse = current && current.method === input.method && current.amount === amount;
      if (current && !reuse) {
        await tx.payments.update({ where: { id: current.id }, data: { status: 'expired' } });
      }
      const payment = reuse ? current : await tx.payments.create({
        data: {
          checkout_group_id: input.checkoutGroupId ?? null,
          repair_order_id: input.repairOrderId ?? null,
          method: input.method,
          amount,
          status: input.method === 'vnpay_sandbox' ? 'pending' : 'unpaid',
        },
      });

      if (idempotencyKey) {
        await tx.idempotency_keys.create({
          data: {
            user_id: customerId, operation: 'payment', request_key: idempotencyKey,
            request_hash: reqHash, resource_id: payment.id, response_status: 201,
          },
        });
      }
      return response(payment, Boolean(reuse));
    }).catch(e => mapDbError(e, 'Không thể khởi tạo thanh toán'));

    const amountNum = asMoney(result.payment.amount) ?? 0;
    const { paymentUrl } = result;

    return {
      id: result.payment.id,
      checkoutGroupId: result.payment.checkout_group_id,
      repairOrderId: result.payment.repair_order_id,
      method: result.payment.method,
      amount: amountNum,
      currency: result.payment.currency,
      status: result.payment.status,
      paymentUrl,
      replay: result.replay,
    };
  }

  async detail(userId: string, roles: string[], paymentId: string) {
    const p = await this.db.payments.findUnique({
      where: { id: paymentId },
      include: {
        checkout_groups: { include: { orders: { select: { provider_id: true } } } },
        repair_orders: { select: { customer_id: true, provider_id: true } },
        payment_transactions: { orderBy: { received_at: 'desc' } },
      },
    });
    if (!p) throw new NotFoundException('Không tìm thấy giao dịch thanh toán');
    const ownerId = p.checkout_groups?.customer_id ?? p.repair_orders?.customer_id;
    const isAdmin = roles.includes('admin');
    if (ownerId !== userId && !isAdmin) {
      const providerIds = new Set<string>();
      for (const o of p.checkout_groups?.orders ?? []) providerIds.add(o.provider_id);
      if (p.repair_orders?.provider_id) providerIds.add(p.repair_orders.provider_id);
      const member = await this.db.provider_members.findFirst({
        where: { user_id: userId, active: true, provider_id: { in: [...providerIds] } },
      });
      if (!member) throw new ForbiddenException('Không có quyền xem giao dịch thanh toán này');
    }
    return {
      id: p.id, checkoutGroupId: p.checkout_group_id, repairOrderId: p.repair_order_id,
      method: p.method, amount: asMoney(p.amount) ?? 0, currency: p.currency, status: p.status,
      refundAllocated: asMoney(p.refund_allocated) ?? 0, refunded: asMoney(p.refunded) ?? 0,
      createdAt: p.created_at,
      transactions: p.payment_transactions.filter(t => t.kind === 'capture').map(t => ({
        id: t.id, gateway: t.gateway, providerTransactionId: t.provider_transaction_id,
        status: t.status, amount: asMoney(t.amount) ?? 0, receivedAt: t.received_at,
      })),
      refunds: p.payment_transactions.filter(t => t.kind === 'refund').map(r => ({
        id: r.id, reference: r.provider_transaction_id, amount: asMoney(r.amount) ?? 0,
        reason: r.reason, status: r.status, createdAt: r.received_at,
      })),
    };
  }

  // VNPay IPN callback: verifies signature, amount, idempotency, and handles late callbacks after cancellation.
  async handleVnpayIpn(query: Record<string, string>) {
    let verify: ReturnType<VnpaySandboxService['verifyIpn']>;
    try {
      verify = this.vnpay.verifyIpn(query as any);
    } catch {
      return { RspCode: '97', Message: 'Invalid signature' };
    }
    if (!verify.isVerified) return { RspCode: '97', Message: 'Checksum failed' };

    const paymentId = String(verify.vnp_TxnRef ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return { RspCode: '01', Message: 'Order not found' };

    // VNPay sends 0 when the customer leaves before paying. That is not an id, and every such payment shares it.
    const providerTxId = Number(query.vnp_TransactionNo) ? String(query.vnp_TransactionNo) : `${paymentId}-${query.vnp_PayDate || 'ipn'}`;
    const callbackAmount = BigInt(Math.round(Number(verify.vnp_Amount)));

    return withActor(this.db, null, async tx => {
      const target = await tx.payments.findUnique({ where: { id: paymentId } });
      if (!target || target.method !== 'vnpay_sandbox') return { RspCode: '01', Message: 'Order not found' };
      await lockSubject(tx, target.checkout_group_id, target.repair_order_id);
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      if (!locked) return { RspCode: '01', Message: 'Order not found' };

      const payment = await tx.payments.findUniqueOrThrow({
        where: { id: paymentId },
        include: {
          checkout_groups: { include: { orders: true } },
          repair_orders: true,
        },
      });

      const duplicate = await tx.payment_transactions.findUnique({
        where: { gateway_provider_transaction_id: { gateway: 'vnpay_sandbox', provider_transaction_id: providerTxId } },
      });
      if (duplicate) return { RspCode: '02', Message: 'Order already confirmed' };

      if (callbackAmount !== payment.amount) return { RspCode: '04', Message: 'Invalid amount' };
      if (settled.includes(payment.status)) return { RspCode: '02', Message: 'Order already confirmed' };

      const customerId = payment.checkout_groups?.customer_id ?? payment.repair_orders?.customer_id;

      // Late callback after cancellation/expiration -> record reconciliation_required, never auto-ship!
      const allOrdersCancelled = payment.checkout_groups
        ? payment.checkout_groups.orders.every(o => o.status === 'cancelled')
        : payment.repair_orders?.status === 'cancelled';

      const orders = payment.checkout_group_id ? await settleableOrders(tx, payment.checkout_group_id) : [];
      if (verify.isSuccess && (allOrdersCancelled || !orders || payment.status !== 'pending'
        || (payment.repair_orders && payment.repair_orders.status !== 'awaiting_settlement'))) {
        if (payment.status === 'pending') {
          await tx.payments.update({ where: { id: payment.id }, data: { status: 'expired' } });
        }
        await tx.payment_transactions.create({
          data: {
            payment_id: payment.id, gateway: 'vnpay_sandbox',
            provider_transaction_id: providerTxId, status: 'reconciliation_required', amount: callbackAmount,
          },
        });
        if (customerId) {
          await this.notifications.notify(
            customerId, 'payment_reconciliation',
            'Hệ thống nhận thanh toán muộn cho đơn đã hủy/hết hạn và đã ghi nhận đối soát hoàn tiền.',
            payment.id, tx,
          );
        }
        return { RspCode: '00', Message: 'Recorded for reconciliation' };
      }

      if (payment.status !== 'pending') return { RspCode: '02', Message: 'Order already closed' };
      if (verify.isSuccess) {
        for (const order of orders!) {
          await confirmHeld(tx, order.id);
          await this.notifications.notifyNewWork(order.provider_id, 'order_new',
            `Đơn #${order.id.slice(0, 8).toUpperCase()} đã thanh toán trực tuyến. Hãy chuẩn bị hàng.`, order.id, tx);
        }
        await tx.payment_transactions.create({
          data: {
            payment_id: payment.id, gateway: 'vnpay_sandbox',
            provider_transaction_id: providerTxId, status: 'succeeded', amount: callbackAmount,
          },
        });
        await tx.payments.update({ where: { id: payment.id }, data: { status: 'paid' } });
        if (payment.repair_orders && payment.repair_orders.status === 'awaiting_settlement') {
          await tx.repair_orders.update({ where: { id: payment.repair_orders.id }, data: { status: 'completed' } });
          await issueRepairWarranty(tx, payment.repair_orders.id, payment.repair_orders.customer_id);
        }
        if (customerId) {
          await this.notifications.notify(customerId, 'payment_succeeded', 'Thanh toán VNPay Sandbox thành công.', payment.id, tx);
        }
        return { RspCode: '00', Message: 'Confirm Success' };
      }

      await tx.payment_transactions.create({
        data: {
          payment_id: payment.id, gateway: 'vnpay_sandbox',
          provider_transaction_id: providerTxId, status: 'failed', amount: callbackAmount,
        },
      });
      await tx.payments.update({ where: { id: payment.id }, data: { status: 'failed' } });
      return { RspCode: '00', Message: 'Recorded failure' };
    });
  }

  /**
   * The customer's browser brings back the same signed result as the IPN. VNPay cannot call a server on localhost,
   * so whichever arrives first settles the payment and the other finds it done (BR-067).
   */
  async handleVnpayReturn(query: Record<string, string>) {
    const { RspCode } = await this.handleVnpayIpn(query);
    if (!['00', '02'].includes(RspCode)) return { status: 'invalid' as const };
    const payment = await this.db.payments.findUniqueOrThrow({
      where: { id: query.vnp_TxnRef },
      include: {
        checkout_groups: { include: { orders: { select: { id: true }, orderBy: { id: 'asc' } } } },
        payment_transactions: { select: { status: true } },
      },
    });
    const late = payment.payment_transactions.some(t => t.status === 'reconciliation_required');
    return {
      status: settled.includes(payment.status) ? 'paid' as const : late ? 'late' as const : 'failed' as const,
      amount: asMoney(payment.amount) ?? 0, repairOrderId: payment.repair_order_id,
      checkoutId: payment.checkout_group_id, orderId: payment.checkout_groups?.orders[0]?.id ?? null,
    };
  }

  async confirmCash(actorId: string, paymentId: string, reference?: string, admin = false) {
    return withActor(this.db, actorId, async tx => {
      const target = await tx.payments.findUnique({ where: { id: paymentId } });
      if (!target) throw new NotFoundException('Không tìm thấy khoản thanh toán');
      await lockSubject(tx, target.checkout_group_id, target.repair_order_id);
      const payment = await tx.payments.findUnique({
        where: { id: paymentId },
        include: {
          checkout_groups: { include: { orders: true } },
          repair_orders: true,
        },
      });
      if (!payment) throw new NotFoundException('Không tìm thấy khoản thanh toán');
      if (!['cod', 'cash'].includes(payment.method)) {
        throw new ConflictException('Chỉ xác nhận thu tiền mặt/COD bằng endpoint này');
      }
      const orders = payment.checkout_groups?.orders.filter(o => o.status !== 'cancelled') ?? [];
      const providers = new Set(orders.map(o => o.provider_id));
      if (payment.repair_orders) providers.add(payment.repair_orders.provider_id);
      if (!admin) {
        const member = providers.size === 1 && await tx.provider_members.findFirst({
          where: { user_id: actorId, active: true, provider_id: [...providers][0] },
        });
        if (!member) throw new ForbiddenException('Chỉ quản trị viên có thể đối soát đơn nhiều cửa hàng');
        // Whoever took the cash at the door cannot also confirm it (BR-107).
        if (payment.taken_by && !['owner', 'manager'].includes(member.member_role)) throw new ForbiddenException('Chủ hoặc quản lý xác nhận tiền nhân viên đã thu');
      }
      if (payment.status === 'paid') return { id: payment.id, status: 'paid' };
      if (payment.status !== 'unpaid' ||
          (payment.repair_orders && payment.repair_orders.status !== 'awaiting_settlement') ||
          (payment.checkout_groups && (!orders.length || orders.some(o => !handedOver.includes(o.status))))) {
        throw new ConflictException('Chưa đủ điều kiện xác nhận thu tiền');
      }

      await recordCash(tx, payment, reference);
      if (payment.repair_orders && payment.repair_orders.status === 'awaiting_settlement') {
        await tx.repair_orders.update({ where: { id: payment.repair_orders.id }, data: { status: 'completed' } });
        await issueRepairWarranty(tx, payment.repair_orders.id, payment.repair_orders.customer_id);
      }
      return { id: payment.id, status: 'paid' };
    }).catch(e => mapDbError(e, 'Không thể xác nhận thanh toán tiền mặt'));
  }

  async createRefund(actorId: string, roles: string[], paymentId: string, amount: number, reason: string, reference: string) {
    return withActor(this.db, actorId, async tx => {
      const payment = await tx.payments.findUnique({
        where: { id: paymentId },
        include: {
          checkout_groups: { include: { orders: { select: { provider_id: true } } } },
          repair_orders: { select: { provider_id: true } },
        },
      });
      if (!payment) throw new NotFoundException('Không tìm thấy thanh toán');
      if (!roles.includes('admin')) {
        const providerIds = new Set<string>();
        for (const o of payment.checkout_groups?.orders ?? []) providerIds.add(o.provider_id);
        if (payment.repair_orders?.provider_id) providerIds.add(payment.repair_orders.provider_id);
        if (providerIds.size !== 1) throw new ForbiddenException('Hoàn tiền nhiều cửa hàng cần quản trị viên');
        const member = await tx.provider_members.findFirst({
          where: { user_id: actorId, active: true, provider_id: { in: [...providerIds] }, member_role: { in: ['owner', 'manager'] } },
        });
        if (!member) throw new ForbiddenException('Không có quyền tạo yêu cầu hoàn tiền cho giao dịch này');
      }
      if (!['paid', 'refund_pending'].includes(payment.status)) {
        throw new ConflictException('Chỉ hoàn tiền cho giao dịch đã thu tiền');
      }
      const refund = await tx.payment_transactions.create({
        data: {
          payment_id: paymentId, kind: 'refund', gateway: 'refund', provider_transaction_id: reference.trim(),
          amount: BigInt(amount), reason: reason.trim(), status: 'pending',
        },
      });
      await tx.payments.update({ where: { id: paymentId }, data: { status: 'refund_pending' } });
      return { id: refund.id, reference: refund.provider_transaction_id, amount, status: refund.status };
    }).catch(e => mapDbError(e, 'Số tiền hoàn vượt quá số đã thanh toán hoặc mã hoàn bị trùng'));
  }

  async resolveRefund(actorId: string, refundId: string, status: 'succeeded' | 'failed') {
    return withActor(this.db, actorId, async tx => {
      const updated = await tx.payment_transactions.update({ where: { id: refundId, kind: 'refund' }, data: { status } });
      const payment = await tx.payments.findUniqueOrThrow({ where: { id: updated.payment_id } });
      const nextPaymentStatus = payment.refunded >= payment.amount
        ? 'refunded'
        : payment.refund_allocated > payment.refunded
          ? 'refund_pending'
          : 'paid';
      await tx.payments.update({ where: { id: payment.id }, data: { status: nextPaymentStatus } });
      return { id: updated.id, status: updated.status, paymentStatus: nextPaymentStatus };
    }).catch(e => mapDbError(e, 'Không thể cập nhật trạng thái hoàn tiền'));
  }
}
