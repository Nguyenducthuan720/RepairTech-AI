import {
  BadRequestException, ConflictException, Injectable, NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, assertNotOwnShop, mapDbError, withActor } from '../../middleware/transaction.helper';
import { digest } from '../commerce/cart.service';
import { InventoryGateway } from '../platform/inventory.gateway';
import { NotificationsService } from '../notifications/notifications.module';
import { ProvidersService } from '../providers/providers.service';
import { serviceRates } from '../services/service-pricing';
import { RepairService } from '../repair/repair.service';
import { holdUntil, shopHours } from '../repair/booking-window';
import { VnpaySandboxService } from '../payments/vnpay.service';

export interface PreviewOrderInput {
  productId: string;
  quantity: number;
  addressId?: string;
  recipient?: string;
  phone?: string;
  address?: string;
  paymentMethod: 'cod' | 'vnpay_sandbox';
  conversationId?: string;
  analysisId?: string;
}

export interface ConfirmOrderInput extends PreviewOrderInput {
  confirmationHash: string;
}

export interface PreviewBundleInput {
  productId: string;
  deviceModelId: string;
  quantity: number;
  date?: string;
  durationMinutes?: number;
}

export interface ConfirmBundleInput {
  productId: string;
  deviceModelId: string;
  quantity: number;
  seenPrice: number;
  technicianId: string;
  startAt: string;
  endAt: string;
  recipient: string;
  phone: string;
  address: string;
  city: string;
  symptoms?: string;
  laborFee?: number;
  inspectionFee?: number;
  paymentMethod?: 'cod' | 'vnpay_sandbox';
  conversationId?: string;
}

@Injectable()
export class AiWorkflowService {
  constructor(
    private readonly db: PrismaService,
    private readonly gateway: InventoryGateway,
    private readonly notifications: NotificationsService,
    private readonly providers: ProvidersService,
    private readonly repair: RepairService,
    private readonly vnpay: VnpaySandboxService,
  ) {}

  private async resolveAddress(userId: string, input: PreviewOrderInput) {
    if (input.addressId) {
      const addr = await this.db.addresses.findFirst({ where: { id: input.addressId, user_id: userId } });
      if (!addr) throw new NotFoundException('Không tìm thấy địa chỉ nhận hàng');
      return { recipient: addr.recipient, phone: addr.phone, address: `${addr.address_line}, ${addr.city}` };
    }
    if (input.recipient && input.phone && input.address) {
      return { recipient: input.recipient.trim(), phone: input.phone, address: input.address.trim() };
    }
    const def = await this.db.addresses.findFirst({
      where: { user_id: userId },
      orderBy: [{ is_default: 'desc' }, { id: 'asc' }],
    });
    if (def) {
      return { recipient: def.recipient, phone: def.phone, address: `${def.address_line}, ${def.city}` };
    }
    throw new BadRequestException('Cần chọn addressId hoặc cung cấp đầy đủ recipient, phone, address');
  }

  /** Build next-step Human-in-the-Loop action cards from verified DB state for an AI analysis. */
  async buildActionProposals(
    userId: string,
    analysisId: string,
    deviceModelId: string | null,
    recommendations: { id: string; product: { id: string; sku: string; name: string } | null; unitPrice: number | null; availableStock: number | null; compatibilityStatus: string }[],
  ) {
    const proposals: Record<string, unknown>[] = [];
    const defaultAddr = await this.db.addresses.findFirst({
      where: { user_id: userId },
      orderBy: [{ is_default: 'desc' }, { id: 'asc' }],
    });

    for (const rec of recommendations) {
      if (rec.product && rec.compatibilityStatus === 'verified' && rec.unitPrice !== null && (rec.availableStock ?? 0) > 0) {
        proposals.push({
          action: 'QUICK_ORDER_PREVIEW',
          requiresUserConfirmation: true,
          label: `Đặt nhanh ${rec.product.name} (${rec.unitPrice.toLocaleString('vi-VN')} đ)`,
          endpoint: 'POST /api/v1/ai/workflows/preview-order',
          suggestedPayload: {
            productId: rec.product.id,
            quantity: 1,
            paymentMethod: 'cod',
            analysisId,
            ...(defaultAddr ? { addressId: defaultAddr.id } : {}),
          },
          paymentOptions: ['cod', 'vnpay_sandbox'],
        });

        // Check if the same verified provider also supports installation service.
        if (deviceModelId) {
          const prod = await this.db.products.findUnique({
            where: { id: rec.product.id },
            include: { seller_profiles: { include: { providers: { include: { service_profiles: true } } } } },
          });
          if (prod?.seller_profiles.providers.status === 'verified' && prod.seller_profiles.providers.service_profiles) {
            proposals.push({
              action: 'BUNDLE_INSTALL_PREVIEW',
              requiresUserConfirmation: true,
              label: `Mua ${rec.product.name} kèm lịch lắp đặt tại ${prod.seller_profiles.providers.name}`,
              endpoint: 'POST /api/v1/ai/workflows/preview-bundle',
              suggestedPayload: { productId: rec.product.id, deviceModelId, quantity: 1 },
            });
          }
        }
      }
    }

    proposals.push({
      action: 'CREATE_REPAIR_REQUEST',
      requiresUserConfirmation: true,
      label: 'Gửi yêu cầu kiểm tra & nhận báo giá từ các trung tâm sửa chữa đã xác minh',
      endpoint: `POST /api/v1/ai/analyses/${analysisId}/to-repair-request`,
      suggestedPayload: { city: defaultAddr?.city ?? 'TP. Hồ Chí Minh' },
    });
    return proposals;
  }

  /** Step 1 of AI mini-order: compute exact live DB price, stock, payment options & confirmation hash. */
  async previewOrder(userId: string, input: PreviewOrderInput) {
    const address = await this.resolveAddress(userId, input);
    const [item] = await this.db.$queryRaw<{
      id: string; sku: string; name: string; seller: string; providerId: string;
      price: bigint | null; available: number; warrantyMonths: number; isDemo: boolean;
    }[]>`
      SELECT c.id, c.sku, c.name, c.seller, p.provider_id AS "providerId",
             c.price, c.available, c.warranty_months AS "warrantyMonths", c.is_demo AS "isDemo"
      FROM public.catalog c JOIN public.products p ON p.id = c.id
      WHERE c.id = ${input.productId}::uuid`;

    if (!item || item.price === null) {
      throw new ConflictException('Sản phẩm chưa mở bán hoặc chưa có giá cố định (cần báo giá)');
    }
    if (input.quantity > item.available) {
      throw new ConflictException(`Số lượng yêu cầu vượt tồn kho hiện tại (${item.available})`);
    }
    const unitPrice = asMoney(item.price) ?? 0;
    const subtotal = unitPrice * input.quantity;
    const shippingFee = 0;
    const total = subtotal + shippingFee;
    const confirmationHash = digest([
      userId, item.id, input.quantity, unitPrice, address, input.paymentMethod,
    ]);

    return {
      requiresUserConfirmation: true,
      confirmationHash,
      product: {
        id: item.id, sku: item.sku, name: item.name, seller: item.seller,
        warrantyMonths: item.warrantyMonths, available: item.available, isDemo: item.isDemo,
      },
      quantity: input.quantity,
      unitPrice,
      subtotal,
      shippingFee,
      total,
      shippingAddress: address,
      paymentMethod: input.paymentMethod,
      paymentGuidance: input.paymentMethod === 'vnpay_sandbox'
        ? 'Thanh toán trực tuyến qua VNPay Sandbox; hệ thống sẽ trả đường dẫn thanh toán có chữ ký sau khi bạn xác nhận.'
        : 'Thanh toán tiền mặt khi nhận hàng (COD); tồn kho được giữ ít nhất 24 giờ sau khi bạn xác nhận.',
      notice: 'AI chỉ chuẩn bị bản xem trước từ dữ liệu thời gian thực. Đơn hàng chỉ được tạo khi bạn bấm xác nhận.',
    };
  }

  /** Step 2 of AI mini-order (Human-in-the-Loop): verify hash & execute atomic checkout + payment init. */
  async confirmOrder(userId: string, key: string, input: ConfirmOrderInput, clientIp: string) {
    if (!key || !/^[a-zA-Z0-9_-]{1,128}$/.test(key)) {
      throw new BadRequestException('Thiếu hoặc sai Idempotency-Key');
    }
    const address = await this.resolveAddress(userId, input);
    const reqHash = digest([input.productId, input.quantity, address, input.paymentMethod, input.confirmationHash]);
    const identity = { user_id: userId, operation: 'ai_quick_order', request_key: key };

    const result = await withActor(this.db, userId, async tx => {
      const prior = await tx.idempotency_keys.findUnique({ where: { user_id_operation_request_key: identity } });
      if (prior) {
        if (prior.request_hash !== reqHash || !prior.resource_id) {
          throw new ConflictException('Idempotency-Key đã được dùng cho yêu cầu khác');
        }
        const existingOrder = await tx.orders.findFirstOrThrow({ where: { checkout_group_id: prior.resource_id } });
        const existingPayment = await tx.payments.findFirstOrThrow({ where: { checkout_group_id: prior.resource_id } });
        return {
          checkoutId: prior.resource_id,
          orderId: existingOrder.id,
          paymentId: existingPayment.id,
          amount: asMoney(existingPayment.amount) ?? 0,
          paymentStatus: existingPayment.status,
          productName: '',
          replay: true,
        };
      }

      // Lock inventory row before verifying live price & hash.
      await tx.$queryRaw`SELECT product_id FROM inventories WHERE product_id = ${input.productId}::uuid FOR UPDATE`;
      const [live] = await tx.$queryRaw<{ id: string; provider_id: string; name: string; price: bigint | null; available: number }[]>`
        SELECT c.id, p.provider_id, c.name, c.price, c.available
        FROM public.catalog c JOIN public.products p ON p.id = c.id
        WHERE c.id = ${input.productId}::uuid`;
      if (!live || live.price === null || live.available < input.quantity) {
        throw new ConflictException('Sản phẩm vừa thay đổi trạng thái hoặc hết hàng');
      }
      await assertNotOwnShop(tx, [live.provider_id], userId);
      const unitPrice = asMoney(live.price) ?? 0;
      const expectedHash = digest([
        userId, live.id, input.quantity, unitPrice, address, input.paymentMethod,
      ]);
      if (expectedHash !== input.confirmationHash) {
        throw new ConflictException('Giá sản phẩm hoặc thông tin đơn vừa thay đổi. Vui lòng xem trước lại trước khi xác nhận.');
      }

      const group = await tx.checkout_groups.create({
        data: { customer_id: userId, shipping_address: address },
      });
      const order = await tx.orders.create({
        data: { customer_id: userId, provider_id: live.provider_id, checkout_group_id: group.id },
      });
      const [line] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO order_items(order_id, provider_id, product_id, quantity, unit_price)
        VALUES (${order.id}::uuid, ${live.provider_id}::uuid, ${live.id}::uuid, ${input.quantity}, ${live.price})
        RETURNING id`;
      const shop = await tx.providers.findUniqueOrThrow({
        where: { id: live.provider_id }, select: { name: true, service_profiles: { select: { opening_hours: true } } },
      });
      const hours = shopHours(shop.service_profiles?.opening_hours);
      const cod = input.paymentMethod === 'cod';
      // Nothing for the shop to confirm until an online payment arrives.
      const expires = cod ? holdUntil(group.created_at, hours) : new Date(group.created_at.getTime() + 24 * 60 * 60 * 1000);
      await tx.stock_reservations.create({
        data: { order_item_id: line.id, product_id: live.id, quantity: input.quantity, expires_at: expires },
      });
      const totalBig = live.price * BigInt(input.quantity);
      const payment = await tx.payments.create({
        data: {
          checkout_group_id: group.id,
          method: input.paymentMethod,
          amount: totalBig,
          status: input.paymentMethod === 'vnpay_sandbox' ? 'pending' : 'unpaid',
        },
      });
      await tx.idempotency_keys.create({
        data: { ...identity, request_hash: reqHash, resource_id: group.id, response_status: 201 },
      });

      if (input.conversationId) {
        const conv = await tx.ai_conversations.findFirst({ where: { id: input.conversationId, user_id: userId } });
        if (conv) {
          await tx.ai_messages.create({
            data: {
              conversation_id: conv.id,
              sender: 'assistant',
              content: `Đã tạo đơn hàng ${order.id.slice(0, 8)} cho ${live.name} (x${input.quantity}) — Tổng: ${(asMoney(totalBig) ?? 0).toLocaleString('vi-VN')} đ (${input.paymentMethod.toUpperCase()}).`,
            },
          });
        }
      }
      await this.notifications.notify(
        userId, 'order_created',
        `Đơn hàng ${order.id.slice(0, 8)} (${live.name}) đã được tạo thành công qua trợ lý AI.`,
        order.id, tx,
      );

      await this.notifications.notifyShop(live.provider_id, 'order_new',
        `Có đơn linh kiện mới #${order.id.slice(0, 8).toUpperCase()} (${live.name}).`, order.id, tx);
      if (cod) await this.notifications.notifyClosed(userId, shop.name, order.id, hours, expires, tx);

      return {
        checkoutId: group.id, orderId: order.id, paymentId: payment.id,
        amount: asMoney(totalBig) ?? 0, paymentStatus: payment.status,
        productName: live.name, replay: false,
      };
    }).catch(e => mapDbError(e, 'Không thể xác nhận đơn hàng'));

    if (!result.replay) this.gateway.inventoryChanged();

    let paymentUrl: string | null = null;
    let paymentWarning: string | null = null;
    if (input.paymentMethod === 'vnpay_sandbox' && result.paymentStatus === 'pending') {
      try {
        paymentUrl = this.vnpay.paymentUrl(result.paymentId, result.amount, clientIp || '127.0.0.1');
      } catch {
        paymentWarning = 'VNPay Sandbox chưa cấu hình khóa môi trường; thanh toán đang ở trạng thái pending và có thể lấy link sau.';
      }
    }

    return {
      checkoutId: result.checkoutId,
      orderId: result.orderId,
      paymentId: result.paymentId,
      method: input.paymentMethod,
      amount: result.amount,
      paymentStatus: result.paymentStatus,
      paymentUrl,
      paymentWarning,
      replay: result.replay,
    };
  }

  /** Step 1 of AI mini-bundle: verify dual provider, compatibility, live part+labor cost & earliest slots. */
  async previewBundle(input: PreviewBundleInput) {
    const prod = await this.db.products.findUnique({
      where: { id: input.productId },
      include: {
        inventories: true,
        seller_profiles: { include: { providers: { include: { service_profiles: true } } } },
      },
    });
    if (!prod || prod.status !== 'published' || prod.price === null) {
      throw new ConflictException('Linh kiện chưa mở bán hoặc chưa có giá');
    }
    const provider = prod.seller_profiles.providers;
    if (provider.status !== 'verified' || !provider.service_profiles) {
      throw new ConflictException('Nhà bán linh kiện này chưa hỗ trợ dịch vụ lắp đặt tại chỗ');
    }
    const compat = await this.db.product_compatibility.findUnique({
      where: { product_id_device_model_id: { product_id: input.productId, device_model_id: input.deviceModelId } },
    });
    if (!compat || compat.status !== 'verified') {
      throw new ConflictException('Linh kiện chưa được xác minh tương thích với model thiết bị');
    }
    const available = (prod.inventories?.on_hand ?? 0) - (prod.inventories?.reserved ?? 0);
    if (input.quantity > available) {
      throw new ConflictException(`Số lượng yêu cầu vượt tồn kho hiện tại (${available})`);
    }

    const category = await this.db.categories.findUniqueOrThrow({ where: { id: prod.category_id } });
    const model = await this.db.device_models.findUniqueOrThrow({
      where: { id: input.deviceModelId }, include: { device_types: true },
    });
    const rates = await serviceRates(this.db, {
      providerId: provider.id, categories: [category.code], device: model.device_types.code,
    });
    const rate = rates[category.code]?.[0];
    if (!rate) throw new ConflictException('Cần yêu cầu báo giá lắp đặt cho thiết bị này.');
    const partUnit = asMoney(prod.price)!;
    const partTotal = asMoney(prod.price * BigInt(input.quantity))!;
    const laborFee = rate.min;

    // Default to tomorrow in Asia/Ho_Chi_Minh if no date provided.
    const targetDate = input.date || new Date(Date.now() + 24 * 3600 * 1000 + 7 * 3600 * 1000).toISOString().slice(0, 10);
    const slotInfo = await this.providers.slots(provider.id, {
      date: targetDate,
      durationMinutes: input.durationMinutes ?? 60,
    });

    return {
      requiresUserConfirmation: true,
      provider: { id: provider.id, name: provider.name, city: provider.city, addressLine: provider.address_line },
      product: { id: prod.id, sku: prod.sku, name: prod.name, unitPrice: partUnit, available },
      quantity: input.quantity,
      partTotal,
      laborFee,
      inspectionFee: rate.fee, servicePriceId: rate.servicePriceId, laborMax: rate.max,
      grandTotal: partTotal + laborFee + rate.fee,
      estimatedGrandTotalMax: partTotal + rate.max + rate.fee,
      pricingBreakdownNote: 'Đơn hàng tính tiền linh kiện một lần. Đơn lắp đặt tính công cơ bản và phí kiểm tra. Phát sinh cần được khách duyệt.',
      date: slotInfo.date,
      availableSlots: slotInfo.slots.slice(0, 10),
    };
  }

  /** Step 2 of AI mini-bundle: execute atomic purchase + installation + optional VNPay URL + chat log. */
  async confirmBundle(userId: string, key: string, input: ConfirmBundleInput, clientIp: string) {
    const bundle = await this.repair.bundlePurchaseAndInstall(userId, key, {
      productId: input.productId,
      deviceModelId: input.deviceModelId,
      quantity: input.quantity,
      seenPrice: input.seenPrice,
      technicianId: input.technicianId,
      startAt: input.startAt,
      endAt: input.endAt,
      recipient: input.recipient,
      phone: input.phone,
      address: input.address,
      city: input.city,
      symptoms: input.symptoms,
      laborFee: input.laborFee, inspectionFee: input.inspectionFee,
    }, input.paymentMethod ?? 'cod');

    if (input.conversationId && !bundle.replay) {
      const conv = await this.db.ai_conversations.findFirst({ where: { id: input.conversationId, user_id: userId } });
      if (conv) {
        await this.db.ai_messages.create({
          data: {
            conversation_id: conv.id,
            sender: 'assistant',
            content: `Đã đặt gói mua linh kiện kèm lắp đặt thành công (Đơn sửa ${bundle.repairOrderId.slice(0, 8)}). Linh kiện: ${bundle.partTotal.toLocaleString('vi-VN')} đ, Công lắp: ${(bundle.laborTotal ?? 0).toLocaleString('vi-VN')} đ.`,
          },
        });
      }
    }

    let paymentUrl: string | null = null;
    let paymentWarning: string | null = null;
    const payment = input.paymentMethod === 'vnpay_sandbox' && await this.db.payments.findFirst({
      where: { checkout_group_id: bundle.checkoutId, method: 'vnpay_sandbox', status: 'pending' },
    });
    if (payment) {
      try {
        paymentUrl = this.vnpay.paymentUrl(payment.id, asMoney(payment.amount) ?? 0, clientIp || '127.0.0.1');
      } catch {
        paymentWarning = 'Chưa tạo được liên kết VNPay. Đơn đang chờ thanh toán, bạn có thể thử lại hoặc chuyển sang trả khi nhận hàng.';
      }
    }
    return { ...bundle, paymentUrl, paymentWarning };
  }
}
