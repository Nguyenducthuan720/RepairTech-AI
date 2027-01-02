import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.module';
import { assertNotOwnShop } from '../../middleware/transaction.helper';
import { AddItemDto, QuantityDto } from './commerce.dto';

export type Tx = Prisma.TransactionClient;
export const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export function money(value: bigint) {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ConflictException('Giá trị vượt giới hạn');
  return Number(value);
}

interface CartRow {
  id: string;
  productId: string;
  providerId: string;
  seller: string | null;
  sku: string | null;
  name: string | null;
  imageUrl: string | null;
  categoryCode: string | null;
  quantity: number;
  price: bigint | null;
  seenPrice: bigint;
  available: number | null;
}

@Injectable()
export class CartService {
  constructor(private readonly db: PrismaService) {}

  // One critical section per customer, including the first add to an empty cart.
  write<T>(customer: string, fn: (tx: Tx) => Promise<T>) {
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${customer}, 0))`;
      await tx.$executeRaw`SELECT set_config('app.actor_id', ${customer}, true)`;
      return fn(tx);
    }, { maxWait: 10000, timeout: 15000 });
  }

  async read(customer: string, tx: Tx = this.db) {
    const rows = await tx.$queryRaw<CartRow[]>`
      SELECT i.id, i.product_id AS "productId", p.provider_id AS "providerId",
             c.seller, c.sku, c.name, c.image_url AS "imageUrl", c.category_code AS "categoryCode",
             i.quantity, c.price, i.seen_price AS "seenPrice", c.available
      FROM cart_items i
      JOIN products p ON p.id=i.product_id LEFT JOIN catalog c ON c.id=i.product_id
      WHERE i.customer_id=${customer}::uuid ORDER BY i.product_id`;
    const items = rows.map(row => ({
      ...row, name: row.name ?? 'Sản phẩm ngừng bán', seller: row.seller ?? 'Không khả dụng',
      available: row.available ?? 0, price: row.price == null ? null : money(row.price),
      seenPrice: money(row.seenPrice), subtotal: money((row.price ?? 0n) * BigInt(row.quantity)),
      priceChanged: row.price !== null && row.seenPrice !== row.price,
    }));
    const subtotal = money(items.reduce((sum, item) => sum + BigInt(item.subtotal), 0n));
    const version = digest(items.map(i => [i.id, i.productId, i.providerId, i.quantity, i.price, i.seenPrice]));
    const canCheckout = items.length > 0 && items.every(i =>
      i.price !== null && !i.priceChanged && i.quantity <= i.available);
    return { items, subtotal, shippingFee: 0, total: subtotal, version, canCheckout };
  }

  private async check(tx: Tx, id: string, quantity: number, price: number) {
    const [product] = await tx.$queryRaw<{ available: number; price: bigint | null }[]>`
      SELECT available, price FROM catalog WHERE id=${id}::uuid`;
    if (!product || product.price === null) throw new ConflictException('Sản phẩm chưa thể đặt mua');
    if (product.price !== BigInt(price)) throw new ConflictException('Giá đã thay đổi. Vui lòng kiểm tra lại.');
    if (quantity > 999 || quantity > product.available) throw new ConflictException('Số lượng vượt tồn kho');
  }

  add(customer: string, dto: AddItemDto) {
    return this.addMany(customer, [dto]);
  }

  addMany(customer: string, items: AddItemDto[]) {
    return this.write(customer, async tx => {
      const shops = await tx.products.findMany({ where: { id: { in: items.map(i => i.productId) } }, select: { provider_id: true } });
      await assertNotOwnShop(tx, shops.map(s => s.provider_id), customer);
      for (const dto of items) {
        const key = { customer_id: customer, product_id: dto.productId };
        const prior = await tx.cart_items.findUnique({ where: { customer_id_product_id: key } });
        const quantity = dto.quantity + (prior?.quantity ?? 0);
        await this.check(tx, dto.productId, quantity, dto.price);
        if (prior) {
          await tx.cart_items.update({ where: { id: prior.id }, data: { quantity, seen_price: dto.price } });
        } else {
          await tx.cart_items.create({ data: { ...key, quantity, seen_price: dto.price } });
        }
      }
      return this.read(customer, tx);
    });
  }

  clear(customer: string) {
    return this.write(customer, async tx => {
      await tx.cart_items.deleteMany({ where: { customer_id: customer } });
      return this.read(customer, tx);
    });
  }

  change(customer: string, id: string, dto?: QuantityDto) {
    return this.write(customer, async tx => {
      const item = await tx.cart_items.findFirst({ where: { id, customer_id: customer } });
      if (!item) throw new NotFoundException('Không tìm thấy mục trong giỏ');
      if (dto) {
        await this.check(tx, item.product_id, dto.quantity, dto.price);
        await tx.cart_items.update({ where: { id }, data: { quantity: dto.quantity, seen_price: dto.price } });
      } else {
        await tx.cart_items.delete({ where: { id } });
      }
      return this.read(customer, tx);
    });
  }
}
