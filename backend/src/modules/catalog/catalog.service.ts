import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import {
  AdjustInventoryDto, CatalogQuery, CreateProductDto, UpdateProductDto,
} from './catalog.dto';
import { CacheService } from '../platform/cache.service';
import { InventoryGateway } from '../platform/inventory.gateway';
import { asMoney, assertProviderMember, mapDbError, withActor } from '../../middleware/transaction.helper';
import { IMAGES_DIR } from '../../config/app.config';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ShoppingQuery } from './shopping-query';
import { buildIndex, correctTypos, searchIndex, type SearchEntry, type SearchSource } from './product-search';

interface Product {
  id: string;
  name: string;
  sku: string;
  description: string | null;
  imageUrl: string | null;
  price: bigint | null;
  priceAsOf: Date;
  category: string;
  categoryCode: string;
  brand: string;
  available: number;
  seller: string;
  isDemo: boolean;
  warrantyMonths: number;
}

// The SQL view enforces seller verification and product moderation.
const columns = Prisma.sql`SELECT id, sku, name, description, image_url AS "imageUrl",
  brand, category, category_code AS "categoryCode", seller, price, price_as_of AS "priceAsOf",
  available, warranty_months AS "warrantyMonths", is_demo AS "isDemo",
  ARRAY(SELECT CASE s.name
    WHEN 'coreCount' THEN s.value || ' nhân' WHEN 'VRAM' THEN s.value || ' GB VRAM'
    WHEN 'power' THEN s.value || ' W' WHEN 'speed' THEN s.value || ' GHz'
    WHEN 'Cooling Type' THEN CASE s.value WHEN 'air' THEN 'Tản khí' ELSE 'Tản nước' END
    ELSE s.value END
    FROM product_specifications s WHERE s.product_id=p.id AND s.name IN
    ('Capacity','Memory Type','Form Factor','Cooling Type','Interface/Type','Efficiency','Wattage','socket','size','VRAM','coreCount','power','speed')
    ORDER BY s.name LIMIT 3) AS highlights FROM public.catalog p`;

function serialize(p: Product) {
  if (p.price !== null && p.price > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Price exceeds safe JSON number range');
  }
  return { ...p, price: p.price === null ? null : Number(p.price) };
}

@Injectable()
export class CatalogService {
  constructor(
    private readonly db: PrismaService,
    private readonly cache: CacheService,
    private readonly gateway: InventoryGateway,
  ) {}

  async shopping(query: ShoppingQuery, modelId: string | null) {
    const filters = [Prisma.sql`p.available > 0 AND p.price BETWEEN ${query.min} AND ${query.max}`];
    if (query.category) filters.push(Prisma.sql`p.category_code = ${query.category}`);
    if (query.sku) filters.push(Prisma.sql`lower(p.sku) = ${query.sku}`);
    if (modelId) filters.push(Prisma.sql`EXISTS (SELECT 1 FROM product_compatibility c
      WHERE c.product_id=p.id AND c.device_model_id=${modelId}::uuid AND c.status='verified')`);
    const spec = (name: string) => Prisma.sql`(SELECT lower(s.value) FROM product_specifications s
      WHERE s.product_id=p.id AND s.name=${name})`;
    if (query.device && !modelId) {
      if (query.category === 'RAM') {
        const laptop = Prisma.sql`coalesce(${spec('Form Factor')},lower(p.name)) ~ 'so[ -]?dimm'`;
        filters.push(query.device === 'laptop' ? laptop : Prisma.sql`NOT (${laptop})`);
      } else if (['SCREEN', 'KEYBOARD', 'CHARGER', 'LAPTOP_BATTERY', 'FAN'].includes(query.category ?? '')) {
        filters.push(Prisma.sql`coalesce(${spec('Thiết bị')},CASE WHEN p.category_code='FAN' THEN 'pc' END)=${query.device}`);
      } else if (query.device === 'laptop' && ['CPU','GPU','CASE','PSU','MAINBOARD'].includes(query.category ?? '')) {
        filters.push(Prisma.sql`${spec('Thiết bị')}='laptop'`);
      }
    }
    if (query.liquid) filters.push(Prisma.sql`${spec('Cooling Type')}='liquid'`);
    if (query.capacityGB !== undefined) {
      // Compare total kit capacity, never the size of one stick inside "(2 x 16 GB)".
      const total = query.capacityGB;
      const capacity = query.category === 'GPU' ? Prisma.sql`${spec('VRAM')} || 'gb'` : spec('Capacity');
      const units = total % 1000 ? total + ' *gb' : '(' + total + ' *gb|' + total / 1000 + ' *tb)';
      filters.push(Prisma.sql`coalesce(${capacity},split_part(lower(p.name),'(',1)) ~ ${'(^|[^0-9])' + units + '([^a-z0-9]|$)'}`);
    }
    for (const term of query.terms) {
      // The parser emits alphanumeric tokens with only literal dots and hyphens.
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/(\d)(pin|w|hz)$/, '$1 *$2');
      const pattern = '(^|[^a-z0-9])' + escaped + '([^a-z0-9]|$)';
      filters.push(Prisma.sql`lower(concat_ws(' ',p.name,p.brand,p.sku)) ~ ${pattern}`);
    }
    const rows = await this.db.$queryRaw<Product[]>(Prisma.sql`${columns}
      WHERE ${Prisma.join(filters,' AND ')} ORDER BY p.price,p.id LIMIT 4`);
    return rows.map(serialize);
  }

  async list(query: CatalogQuery, model?: string) {
    const { q, page, pageSize, categoryCode, brand, minPrice, maxPrice, inStock, sort } = query;
    const term = q?.trim();
    let hits: ReturnType<typeof searchIndex> | null = null;
    let correctedQuery: string | undefined;
    if (term) {
      const index = await this.searchEntries();
      hits = searchIndex(index, term);
      const fixed = hits.length ? null : correctTypos(term, index);
      const retry = fixed ? searchIndex(index, fixed) : [];
      if (fixed && retry.length) [hits, correctedQuery] = [retry, fixed];
    }
    // A subquery is hashed. "= ANY(array)" compares row by row and crawls with thousands of hits.
    const among = (ids: string[]) => Prisma.sql`p.id IN (SELECT unnest(${ids}::uuid[]))`;
    const search = hits ? Prisma.sql`AND ${among(hits.map(h => h.id))}` : Prisma.empty;
    const cat = categoryCode?.trim()
      ? Prisma.sql`AND lower(p.category_code) = lower(${categoryCode.trim()})` : Prisma.empty;
    const br = brand?.trim()
      ? Prisma.sql`AND lower(p.brand) = lower(${brand.trim()})` : Prisma.empty;
    const minP = minPrice !== undefined ? Prisma.sql`AND p.price IS NOT NULL AND p.price >= ${BigInt(minPrice)}` : Prisma.empty;
    const maxP = maxPrice !== undefined ? Prisma.sql`AND p.price IS NOT NULL AND p.price <= ${BigInt(maxPrice)}` : Prisma.empty;
    const stock = inStock ? Prisma.sql`AND p.available > 0` : Prisma.empty;
    const compatible = model ? Prisma.sql`AND EXISTS (
      SELECT FROM public.product_compatibility c WHERE c.product_id=p.id
      AND c.device_model_id=${model}::uuid AND c.status='verified')` : Prisma.empty;
    const spec = query.specName && query.specValue ? Prisma.sql`AND EXISTS (
      SELECT FROM product_specifications s WHERE s.product_id=p.id
        AND s.name=${query.specName} AND s.value=${query.specValue})` : Prisma.empty;
    const ranked = (rank: number) => hits!.filter(h => h.rank === rank).map(h => h.id);
    const orderBy = hits && sort === 'relevance'
      ? Prisma.sql`ORDER BY ${among(ranked(0))} DESC, ${among(ranked(1))} DESC,
          p.available > 0 DESC, p.name, p.id`
      : sort === 'newest'
      ? Prisma.sql`ORDER BY (SELECT created_at FROM products WHERE id=p.id) DESC, p.id`
      : sort === 'price_asc'
      ? Prisma.sql`ORDER BY p.price ASC NULLS LAST, p.name, p.id`
      : sort === 'price_desc'
        ? Prisma.sql`ORDER BY p.price DESC NULLS LAST, p.name, p.id`
        : Prisma.sql`ORDER BY p.name, p.id`;
    const where = Prisma.sql`WHERE true ${search} ${cat} ${br} ${minP} ${maxP} ${stock} ${compatible} ${spec}`;
    const [rows, [count]] = await this.db.$transaction([
      this.db.$queryRaw<Product[]>`${columns} ${where} ${orderBy}
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM public.catalog p ${where}`,
    ], { isolationLevel: 'RepeatableRead' });
    return { items: rows.map(serialize), total: count.total, page, pageSize, ...(correctedQuery ? { correctedQuery } : {}) };
  }

  private index?: { stamp: string; readAt: number; entries: SearchEntry[] };

  /** Searchable text only. Price, stock and visibility always come from the live view. */
  private async searchEntries() {
    const [{ stamp }] = await this.db.$queryRaw<{ stamp: string }[]>`
      SELECT count(*) || ':' || coalesce(sum(hashtext(id || name || sku)), 0) AS stamp FROM catalog`;
    // Specifications are outside the stamp, so another process's edit shows up within a minute.
    if (this.index?.stamp === stamp && Date.now() - this.index.readAt < 60_000) return this.index.entries;
    const rows = await this.db.$queryRaw<SearchSource[]>`
      SELECT p.id, p.name, p.sku, p.brand, p.category, p.category_code AS "categoryCode", s.specs, s.size
      FROM catalog p LEFT JOIN (
        SELECT product_id,
          string_agg(CASE name WHEN 'coreCount' THEN value || ' nhân' WHEN 'power' THEN value || ' W' ELSE value END, ' ')
            FILTER (WHERE value !~ 'https?://') AS specs,
          string_agg(CASE name WHEN 'VRAM' THEN value || ' GB' ELSE value END, ' ')
            FILTER (WHERE name IN ('Capacity', 'VRAM')) AS size
        FROM product_specifications GROUP BY product_id
      ) s ON s.product_id = p.id`;
    this.index = { stamp, readAt: Date.now(), entries: buildIndex(rows) };
    return this.index.entries;
  }

  async detail(id: string) {
    const [row] = await this.db.$queryRaw<Product[]>`${columns} WHERE id=${id}::uuid`;
    if (!row) throw new NotFoundException('Không tìm thấy sản phẩm');
    return serialize(row);
  }

  /** Only products still on sale, with their current price and stock (BR-071). */
  async favorites(userId: string) {
    const rows = await this.db.$queryRaw<Product[]>`${columns}
      JOIN favorites f ON f.product_id=p.id AND f.user_id=${userId}::uuid ORDER BY f.created_at DESC, p.id LIMIT 200`;
    return rows.map(serialize);
  }

  async addFavorite(userId: string, productId: string) {
    await this.detail(productId);
    await this.db.favorites.createMany({ data: { user_id: userId, product_id: productId }, skipDuplicates: true });
  }

  async removeFavorite(userId: string, productId: string) {
    await this.db.favorites.deleteMany({ where: { user_id: userId, product_id: productId } });
  }

  async compare(rawIds: string) {
    const ids = [...new Set((typeof rawIds === 'string' ? rawIds : '').split(',').map(s => s.trim()).filter(Boolean))];
    if (ids.length < 2 || ids.length > 4 || ids.some(id => !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))) {
      throw new BadRequestException('Cần truyền từ 2 đến 4 UUID sản phẩm hợp lệ cách nhau bởi dấu phẩy');
    }
    const items = await this.db.$queryRaw<Product[]>`${columns} WHERE id = ANY(${ids}::uuid[])`;
    if (items.length !== ids.length) throw new NotFoundException('Không tìm đủ sản phẩm để so sánh');
    const specs = await this.db.product_specifications.findMany({
      where: { product_id: { in: items.map(i => i.id) } },
    });
    const specKeys = [...new Set(specs.map(s => s.name))].sort();
    const specByProduct = new Map<string, Record<string, string>>();
    for (const s of specs) {
      const rec = specByProduct.get(s.product_id) ?? {};
      rec[s.name] = s.value;
      specByProduct.set(s.product_id, rec);
    }
    return {
      specKeys,
      products: items.map(p => ({ ...serialize(p), specifications: specByProduct.get(p.id) ?? {} })),
    };
  }

  async specifications(productId: string) {
    await this.detail(productId);
    const specs = await this.db.product_specifications.findMany({
      where: { product_id: productId },
      orderBy: { name: 'asc' },
    });
    return specs.map(s => ({ name: s.name, value: s.value }));
  }

  async compatibility(productId: string) {
    await this.detail(productId);
    const rows = await this.db.product_compatibility.findMany({
      where: { product_id: productId, status: 'verified' },
      include: { device_models: { include: { brands: true, device_types: true } } },
    });
    return rows.map(r => ({
      deviceModelId: r.device_model_id,
      brand: r.device_models.brands.name,
      model: r.device_models.model,
      type: r.device_models.device_types.code,
      status: r.status,
      requirements: typeof r.requirements === 'string' ? r.requirements
        : (r.requirements as { note?: string } | null)?.note ?? null,
      sourceRef: r.source_ref,
    }));
  }

  async filters(category?: string) {
    if (category && (typeof category !== 'string' || !/^[A-Z0-9_]{1,40}$/.test(category))) {
      throw new BadRequestException('Danh mục không hợp lệ');
    }
    const filter = category ? Prisma.sql`WHERE p.category_code = ${category}` : Prisma.empty;
    const [brands, specs] = await Promise.all([
      this.db.$queryRaw`SELECT p.brand, count(*)::int AS count FROM catalog p ${filter}
        GROUP BY p.brand ORDER BY count(*) DESC,p.brand`,
      category ? this.db.$queryRaw`SELECT s.name,s.value,count(*)::int AS count
        FROM product_specifications s JOIN catalog p ON p.id=s.product_id
        WHERE p.category_code=${category} AND s.name IN
          ('Capacity','Memory Type','Form Factor','Cooling Type','Interface/Type','Efficiency','Wattage','socket','size','VRAM','coreCount')
        GROUP BY s.name,s.value ORDER BY s.name,count(*) DESC,s.value` : [],
    ]);
    return { brands, specs };
  }

  categories() {
    return this.db.$queryRaw`SELECT c.id,c.code,c.name,count(p.id)::int AS count,
      min(p.image_url) AS "imageUrl" FROM categories c
      LEFT JOIN catalog p ON p.category_code=c.code GROUP BY c.id ORDER BY c.code`;
  }

  brands() {
    return this.db.brands.findMany({ orderBy: { name: 'asc' } });
  }

  deviceTypes() {
    return this.db.device_types.findMany({ orderBy: { code: 'asc' } });
  }

  models() {
    // Cache reference data only. Prices and inventory must come from the live view.
    return this.cache.remember('catalog:device-models:v2', 120, async () => {
      const models = await this.db.device_models.findMany({
        select: {
          id: true, model: true, brands: { select: { name: true } }, device_types: { select: { code: true } },
          product_compatibility: { where: { status: 'verified' }, select: { product_id: true }, take: 1 },
        },
        orderBy: [{ brands: { name: 'asc' } }, { model: 'asc' }],
      });
      return models.map(d => ({
        id: d.id, model: d.model, brand: d.brands.name, type: d.device_types.code,
        hasVerifiedParts: d.product_compatibility.length > 0,
      }));
    });
  }

  async listSellerProducts(userId: string, providerId?: string) {
    const memberships = await this.db.provider_members.findMany({
      where: { user_id: userId, active: true, ...(providerId ? { provider_id: providerId } : {}) },
      select: { provider_id: true },
    });
    const ids = memberships.map(m => m.provider_id);
    if (!ids.length) return [];
    const rows = await this.db.products.findMany({
      where: { provider_id: { in: ids } },
      include: {
        brands: true, categories: true, inventories: true, product_specifications: true,
      },
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    });
    return rows.map(p => ({
      id: p.id, providerId: p.provider_id, sku: p.sku, name: p.name, description: p.description,
      imageUrl: p.image_url, price: asMoney(p.price), priceAsOf: p.price_as_of,
      warrantyMonths: p.warranty_months, status: p.status,
      brand: p.brands.name, categoryCode: p.categories.code, category: p.categories.name,
      onHand: p.inventories?.on_hand ?? 0, reserved: p.inventories?.reserved ?? 0,
      available: (p.inventories?.on_hand ?? 0) - (p.inventories?.reserved ?? 0),
      specifications: p.product_specifications.map(s => ({ name: s.name, value: s.value })),
    }));
  }

  async createProduct(userId: string, dto: CreateProductDto) {
    return withActor(this.db, userId, async tx => {
      const member = await assertProviderMember(tx, dto.providerId, userId, ['owner', 'manager']);
      if (member.providers.status !== 'verified') {
        throw new ForbiddenException('Đơn vị bán chưa được xác minh');
      }
      const seller = await tx.seller_profiles.findUnique({ where: { provider_id: dto.providerId } });
      if (!seller) throw new ForbiddenException('Đơn vị chưa có hồ sơ nhà bán hàng');
      const created = await tx.products.create({
        data: {
          provider_id: dto.providerId, category_id: dto.categoryId, brand_id: dto.brandId,
          sku: dto.sku.trim(), name: dto.name.trim(), description: dto.description?.trim() ?? null,
          image_url: dto.imageUrl?.trim() ?? null,
          price: dto.price !== undefined && dto.price !== null ? BigInt(dto.price) : null,
          warranty_months: dto.warrantyMonths ?? 0,
          status: dto.status ?? 'draft',
        },
      });
      if (dto.specifications?.length) {
        await tx.product_specifications.createMany({
          data: dto.specifications.map(s => ({
            product_id: created.id, name: s.name.trim(), value: s.value.trim(),
          })),
        });
      }
      return {
        id: created.id, providerId: created.provider_id, sku: created.sku, name: created.name,
        price: asMoney(created.price), warrantyMonths: created.warranty_months, status: created.status,
      };
    }).catch(e => mapDbError(e, 'Không thể tạo sản phẩm (kiểm tra SKU trùng hoặc mã tham chiếu)'));
  }

  async updateProduct(userId: string, productId: string, dto: UpdateProductDto) {
    const result = await withActor(this.db, userId, async tx => {
      const existing = await tx.products.findUnique({ where: { id: productId } });
      if (!existing) throw new NotFoundException('Không tìm thấy sản phẩm');
      await assertProviderMember(tx, existing.provider_id, userId, ['owner', 'manager']);
      const updated = await tx.products.update({
        where: { id: productId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
          ...(dto.imageUrl !== undefined ? { image_url: dto.imageUrl.trim() } : {}),
          ...(dto.price !== undefined ? { price: dto.price === null ? null : BigInt(dto.price) } : {}),
          ...(dto.warrantyMonths !== undefined ? { warranty_months: dto.warrantyMonths } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        },
      });
      if (dto.specifications !== undefined) {
        await tx.product_specifications.deleteMany({ where: { product_id: productId } });
        if (dto.specifications.length) {
          await tx.product_specifications.createMany({
            data: dto.specifications.map(s => ({
              product_id: productId, name: s.name.trim(), value: s.value.trim(),
            })),
          });
        }
      }
      return {
        id: updated.id, sku: updated.sku, name: updated.name,
        price: asMoney(updated.price), priceAsOf: updated.price_as_of,
        warrantyMonths: updated.warranty_months, status: updated.status,
      };
    }).catch(e => mapDbError(e, 'Không thể cập nhật sản phẩm'));
    this.index = undefined;
    this.gateway.inventoryChanged();
    return result;
  }

  async adjustInventory(userId: string, productId: string, dto: AdjustInventoryDto) {
    const result = await withActor(this.db, userId, async tx => {
      const product = await tx.products.findUnique({ where: { id: productId } });
      if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
      await assertProviderMember(tx, product.provider_id, userId, ['owner', 'manager', 'staff']);
      const [inv] = await tx.$queryRaw<{ on_hand: number; reserved: number }[]>`
        SELECT on_hand, reserved FROM inventories WHERE product_id = ${productId}::uuid FOR UPDATE`;
      if (!inv) throw new NotFoundException('Không tìm thấy bản ghi tồn kho');
      if (dto.onHand < inv.reserved) {
        throw new ConflictException(`Tồn kho mới không được nhỏ hơn số lượng đang giữ (${inv.reserved})`);
      }
      const delta = dto.onHand - inv.on_hand;
      if (delta !== 0) {
        await tx.inventories.update({
          where: { product_id: productId },
          data: { on_hand: dto.onHand },
        });
        await tx.stock_movements.create({
          data: {
            product_id: productId,
            delta_on_hand: delta,
            delta_reserved: 0,
            reason: dto.reason?.trim() || 'seller_adjustment',
          },
        });
      }
      return { productId, onHand: dto.onHand, reserved: inv.reserved, available: dto.onHand - inv.reserved };
    }).catch(e => mapDbError(e, 'Không thể cập nhật tồn kho'));
    if (dto.onHand >= 0) this.gateway.inventoryChanged();
    return result;
  }

  async uploadProductImage(userId: string, productId: string, file?: { buffer: Buffer; mimetype: string; size: number }) {
    if (!file?.buffer?.length) throw new BadRequestException('Cần tải lên tệp ảnh (field: file)');
    if (file.size > 5 * 1024 * 1024) throw new BadRequestException('Kích thước ảnh vượt quá 5 MB');
    const b = file.buffer;
    let ext: 'png' | 'jpg' | 'webp' | null = null;
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) ext = 'png';
    else if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ext = 'jpg';
    else if (b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') ext = 'webp';
    if (!ext) throw new BadRequestException('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP hợp lệ');

    const result = await withActor(this.db, userId, async tx => {
      const existing = await tx.products.findUnique({ where: { id: productId } });
      if (!existing) throw new NotFoundException('Không tìm thấy sản phẩm');
      await assertProviderMember(tx, existing.provider_id, userId, ['owner', 'manager']);
      const targetDir = join(IMAGES_DIR, 'products');
      mkdirSync(targetDir, { recursive: true });
      const fileName = `${productId}-${randomUUID().slice(0, 8)}.${ext}`;
      writeFileSync(join(targetDir, fileName), file.buffer);
      const imageUrl = `/images/products/${fileName}`;
      await tx.products.update({ where: { id: productId }, data: { image_url: imageUrl } });
      return { productId, imageUrl };
    });
    this.gateway.inventoryChanged();
    return result;
  }
}
