import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, mapDbError, Tx, withActor } from '../../middleware/transaction.helper';
import { dropMember, isAdmin, lockAccess, setMember, setTechnician, stopTechnician, syncShopRoles } from '../providers/staff';
import { auditEntities, auditView } from './audit-view';
import { brandName } from '../catalog/catalog.service';
import { linesOf, linesTotal } from '../../middleware/lines';
import { InventoryGateway } from '../platform/inventory.gateway';
import { NotificationsService } from '../notifications/notifications.module';
import {
  AssignShopDto, AuditQueryDto, CreateDeviceModelDto,
  CreateFaultDto, CreateFaultPartMappingDto, CreateKnowledgeDocumentDto,
  UpdateUserStatusDto, UpsertCompatibilityDto, UserQueryDto,
} from './admin.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly db: PrismaService,
    private readonly gateway: InventoryGateway,
    private readonly notifications: NotificationsService,
  ) {}

  async listProviders(status?: string) {
    const rows = await this.db.providers.findMany({
      where: status ? { status } : {},
      orderBy: { created_at: 'desc' },
    });
    return rows.map(p => ({
      id: p.id, name: p.name, city: p.city, addressLine: p.address_line,
      status: p.status, isDemo: p.is_demo, verifiedAt: p.verified_at,
      isSeller: p.is_seller, isServiceProvider: p.is_service,
      createdAt: p.created_at,
    }));
  }

  async moderateProvider(adminId: string, providerId: string, action: 'verified' | 'rejected' | 'suspended') {
    return withActor(this.db, adminId, async tx => {
      const provider = await tx.providers.findUnique({
        where: { id: providerId },
        include: { provider_members: { where: { active: true } } },
      });
      if (!provider) throw new NotFoundException('Không tìm thấy đơn vị cung cấp');
      const now = new Date();
      await tx.providers.update({
        where: { id: providerId },
        data: {
          status: action,
          ...(action === 'verified' ? { verified_at: now, verified_by: adminId } : {}),
        },
      });
      if (action === 'verified') {
        for (const { user_id } of provider.provider_members) {
          await syncShopRoles(tx, user_id);
          await this.notifications.notify(user_id, 'provider_verified',
            `Đơn vị "${provider.name}" đã được xác minh và kích hoạt.`, providerId, tx);
        }
      }
      return { id: providerId, status: action };
    });
  }

  async listUsers({ status, q }: UserQueryDto) {
    const term = q?.trim();
    const like = { contains: term, mode: 'insensitive' as const };
    const rows = await this.db.users.findMany({
      where: {
        // Counter customers have no account to manage.
        is_walk_in: false,
        ...(status ? { status } : {}),
        ...(term ? { OR: [{ email: like }, { full_name: like }, { phone: like }] } : {}),
      },
      select: {
        id: true, email: true, full_name: true, phone: true, status: true, created_at: true,
        roles: true,
        provider_members: {
          where: { active: true },
          select: {
            provider_id: true, member_role: true, technician_active: true, providers: { select: { name: true } },
          },
        },
      },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
    return rows.map(u => ({
      id: u.id, email: u.email, fullName: u.full_name, phone: u.phone,
      status: u.status, roles: u.roles, createdAt: u.created_at,
      shops: u.provider_members.map(m => ({
        providerId: m.provider_id, name: m.providers.name,
        position: m.member_role === 'staff' && m.technician_active ? 'technician' : m.member_role,
      })),
    }));
  }

  /** Grants or withdraws administrator access (BR-057). Nobody can withdraw their own, so one admin always remains. */
  async setAdmin(actorId: string, userId: string, enabled: boolean) {
    if (actorId === userId) throw new ConflictException('Bạn không thể tự đổi quyền quản trị của mình');
    return withActor(this.db, actorId, async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('admin-roles', 0))`;
      await lockAccess(tx, userId);
      // Another admin may have withdrawn this one's access while the request waited.
      if (!await isAdmin(tx, actorId)) throw new ForbiddenException('Bạn không còn quyền quản trị');
      const target = await tx.users.findUnique({ where: { id: userId } });
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản');
      if (enabled) {
        if (target.status !== 'active') throw new ConflictException('Chỉ cấp quyền cho tài khoản đang hoạt động');
        if (await tx.provider_members.count({ where: { user_id: userId, active: true } })) {
          throw new ConflictException('Tài khoản này đang là người của cửa hàng. Hãy gỡ khỏi cửa hàng trước khi cấp quyền quản trị');
        }
      }
      if (target.roles.includes('admin') !== enabled) {
        await tx.users.update({ where: { id: userId }, data: {
          roles: enabled ? [...target.roles, 'admin'] : target.roles.filter(r => r !== 'admin'),
        } });
      }
      await this.notifications.notify(userId, 'access_changed',
        enabled ? 'Bạn đã được cấp quyền quản trị.' : 'Quyền quản trị của bạn đã được thu lại.', undefined, tx);
      return { id: userId, admin: enabled };
    });
  }

  /** Makes an account a manager or technician of a verified shop, replacing its earlier position there. */
  async assignShop(actorId: string, userId: string, { providerId, position }: AssignShopDto) {
    return withActor(this.db, actorId, async tx => {
      const [target, provider] = await Promise.all([
        tx.users.findUnique({ where: { id: userId } }), tx.providers.findUnique({ where: { id: providerId } }),
      ]);
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản');
      if (!provider) throw new NotFoundException('Không tìm thấy cửa hàng');
      if (target.status !== 'active') throw new ConflictException('Chỉ cấp quyền cho tài khoản đang hoạt động');
      if (provider.status !== 'verified') throw new ConflictException('Cửa hàng chưa được xác minh');
      await setMember(tx, providerId, userId, position === 'manager' ? 'manager' : 'staff');
      if (position === 'technician') await setTechnician(tx, providerId, userId);
      else await stopTechnician(tx, providerId, userId);
      await syncShopRoles(tx, userId);
      await this.notifications.notify(userId, 'access_changed',
        `Bạn đã được thêm làm ${{ manager: 'quản lý', staff: 'nhân viên', technician: 'kỹ thuật viên' }[position]} của ${provider.name}.`, providerId, tx);
      return { id: userId, providerId, position };
    });
  }

  async removeFromShop(actorId: string, userId: string, providerId: string) {
    return withActor(this.db, actorId, async tx => {
      await dropMember(tx, providerId, userId);
      const { name } = await tx.providers.findUniqueOrThrow({ where: { id: providerId } });
      await this.notifications.notify(userId, 'access_changed', `Bạn không còn là người của ${name}.`, providerId, tx);
      return { id: userId, providerId, removed: true };
    });
  }

  async updateUserStatus(adminId: string, userId: string, dto: UpdateUserStatusDto) {
    return withActor(this.db, adminId, async tx => {
      const existing = await tx.users.findUnique({ where: { id: userId } });
      if (!existing) throw new NotFoundException('Không tìm thấy tài khoản');
      if (dto.status !== 'active' && await isAdmin(tx, userId)) {
        throw new ConflictException('Hãy thu quyền quản trị của tài khoản này trước khi khóa');
      }
      await tx.users.update({ where: { id: userId }, data: { status: dto.status } });
      if (dto.status !== 'active') {
        await tx.user_tokens.updateMany({
          where: { user_id: userId, purpose: 'refresh', revoked_at: null },
          data: { revoked_at: new Date() },
        });
      }
      return { id: userId, status: dto.status };
    });
  }

  async listPendingProducts(page = 1, query = '') {
    if (!Number.isInteger(page) || page < 1 || page > 100000 || typeof query !== 'string' || query.length > 150) {
      throw new BadRequestException('Trang hoặc từ khóa không hợp lệ');
    }
    const term = query.trim();
    const rows = await this.db.products.findMany({
      where: {
        status: { in: ['pending', 'draft'] },
        ...(term ? { OR: [
          { sku: { contains: term, mode: 'insensitive' as const } },
          { name: { contains: term, mode: 'insensitive' as const } },
        ] } : {}),
      },
      include: { categories: true, providers: { select: { name: true, status: true, is_demo: true } } },
      orderBy: [{ status: 'desc' }, { created_at: 'asc' }, { id: 'asc' }],
      take: 100, skip: (page - 1) * 100,
    });
    return rows.map(p => ({
      id: p.id, sku: p.sku, name: p.name, status: p.status, price: asMoney(p.price),
      imageUrl: p.image_url, isDemo: p.providers.is_demo,
      warrantyMonths: p.warranty_months, brand: p.brand, category: p.categories.code,
      seller: p.providers.name, sellerStatus: p.providers.status,
    }));
  }

  async moderateProduct(adminId: string, productId: string, status: 'published' | 'rejected') {
    const res = await withActor(this.db, adminId, async tx => {
      const existing = await tx.products.findUnique({ where: { id: productId } });
      if (!existing) throw new NotFoundException('Không tìm thấy sản phẩm');
      if (status === 'published' && (existing.price === null || existing.price <= 0n)) {
        throw new BadRequestException('Sản phẩm cần có đơn giá hợp lệ trước khi duyệt mở bán');
      }
      const now = new Date();
      const updated = await tx.products.update({
        where: { id: productId },
        data: { status, reviewed_by: adminId, reviewed_at: now },
      });
      return { id: updated.id, status: updated.status, reviewedAt: updated.reviewed_at };
    });
    if (status === 'published') this.gateway.inventoryChanged();
    return res;
  }

  async createDeviceModel(adminId: string, dto: CreateDeviceModelDto) {
    return withActor(this.db, adminId, async tx => {
      const created = await tx.device_models.create({
        data: {
          device_type: dto.deviceType, brand: await brandName(tx, dto.brand),
          model: dto.model.trim(), source_ref: dto.sourceRef.trim(),
          specifications: (dto.specifications ?? {}) as Prisma.InputJsonValue,
        },
      });
      return { id: created.id, model: created.model, sourceRef: created.source_ref };
    }).catch(e => mapDbError(e, 'Model thiết bị đã tồn tại'));
  }

  async upsertCompatibility(adminId: string, dto: UpsertCompatibilityDto) {
    if (dto.status !== 'unknown' && !dto.sourceRef?.trim()) {
      throw new BadRequestException('Cần nhập nguồn đối chiếu khi kết luận tương thích hoặc không tương thích');
    }
    return withActor(this.db, adminId, async tx => {
      const now = new Date();
      const row = await tx.product_compatibility.upsert({
        where: { product_id_device_model_id: { product_id: dto.productId, device_model_id: dto.deviceModelId } },
        update: {
          status: dto.status,
          source_ref: dto.sourceRef?.trim() ?? null,
          ...(dto.requirements ? { requirements: dto.requirements as Prisma.InputJsonValue } : {}),
          reviewed_by: dto.status === 'unknown' ? null : adminId,
          reviewed_at: dto.status === 'unknown' ? null : now,
        },
        create: {
          product_id: dto.productId,
          device_model_id: dto.deviceModelId,
          status: dto.status,
          source_ref: dto.sourceRef?.trim() ?? null,
          requirements: (dto.requirements ?? {}) as Prisma.InputJsonValue,
          reviewed_by: dto.status === 'unknown' ? null : adminId,
          reviewed_at: dto.status === 'unknown' ? null : now,
        },
      });
      return {
        productId: row.product_id, deviceModelId: row.device_model_id,
        status: row.status, sourceRef: row.source_ref, reviewedAt: row.reviewed_at,
      };
    }).catch(e => mapDbError(e, 'Không thể lưu dữ liệu tương thích'));
  }

  async listFaults() {
    const [rows, categories] = await Promise.all([
      this.db.faults.findMany({ orderBy: { code: 'asc' } }), this.db.categories.findMany({ orderBy: { code: 'asc' } }),
    ]);
    return rows.map(f => ({
      id: f.id, code: f.code, name: f.name, category: f.category,
      partCategories: categories.flatMap(c => {
        const sourceRef = (f.parts as Record<string, string>)[c.code];
        return sourceRef === undefined ? [] : [{ categoryId: c.id, code: c.code, name: c.name, sourceRef }];
      }),
    }));
  }

  async listCompatibility(page = 1, query = '', status?: string) {
    if (!Number.isInteger(page) || page < 1 || page > 10000 || typeof query !== 'string' || query.length > 120) {
      throw new BadRequestException('Tham số phân trang hoặc tìm kiếm không hợp lệ');
    }
    const term = query.trim();
    const where: Prisma.product_compatibilityWhereInput = {
      ...(status && ['verified', 'unknown', 'incompatible'].includes(status) ? { status } : {}),
      ...(term ? {
        OR: [
          { device_models: { model: { contains: term, mode: 'insensitive' } } },
          { device_models: { brand: { contains: term, mode: 'insensitive' } } },
          { products: { name: { contains: term, mode: 'insensitive' } } },
          { products: { sku: { contains: term, mode: 'insensitive' } } },
        ],
      } : {}),
    };
    const [total, rows] = await Promise.all([
      this.db.product_compatibility.count({ where }),
      this.db.product_compatibility.findMany({
        where,
        include: {
          device_models: true,
          products: { include: { categories: true } },
        },
        orderBy: [{ status: 'asc' }, { reviewed_at: 'desc' }],
        take: 50,
        skip: (page - 1) * 50,
      }),
    ]);
    return {
      total,
      page,
      items: rows.map(r => ({
        productId: r.product_id,
        deviceModelId: r.device_model_id,
        status: r.status,
        sourceRef: r.source_ref,
        requirements: r.requirements,
        reviewedAt: r.reviewed_at,
        deviceType: r.device_models.device_type,
        deviceBrand: r.device_models.brand,
        deviceModel: r.device_models.model,
        productSku: r.products.sku,
        productName: r.products.name,
        categoryCode: r.products.categories.code,
      })),
    };
  }

  async listOrders(status?: string, limit = 50) {
    const take = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 200) : 50;
    const rows = await this.db.orders.findMany({
      where: status ? { status } : {},
      include: {
        order_items: { select: { unit_price: true, quantity: true } },
        providers: { select: { name: true, city: true } },
        checkout_groups: { select: { payments: {
          where: { status: { notIn: ['expired', 'failed'] } }, select: { id: true, method: true, status: true }, take: 1,
        } } },
      },
      orderBy: { created_at: 'desc' },
      take,
    });
    const customerIds = [...new Set(rows.map(o => o.customer_id))];
    const users = customerIds.length
      ? await this.db.users.findMany({
          where: { id: { in: customerIds } },
          select: { id: true, full_name: true, email: true },
        })
      : [];
    const userMap = new Map(users.map(u => [u.id, u]));
    return rows.map(o => {
      const itemsSum = o.order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
      const total = itemsSum + o.shipping_fee - o.discount;
      const customer = userMap.get(o.customer_id);
      return {
        id: o.id,
        status: o.status,
        total: asMoney(total),
        shippingFee: asMoney(o.shipping_fee),
        customerName: customer?.full_name ?? 'Khách hàng',
        customerEmail: customer?.email ?? '',
        sellerName: o.providers.name,
        sellerCity: o.providers.city,
        itemCount: o.order_items.length,
        payment: o.checkout_groups.payments[0] ?? null,
        createdAt: o.created_at,
      };
    });
  }

  async listRepairOrders(status?: string, limit = 50) {
    const take = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 200) : 50;
    const rows = await this.db.repair_orders.findMany({
      where: status ? { status } : {},
      include: {
        repair_requests: { select: { device_description: true, symptoms: true, city: true } },
      },
      orderBy: { created_at: 'desc' },
      take,
    });
    const userIds = [
      ...new Set([
        ...rows.map(r => r.customer_id),
        ...rows.map(r => r.technician_user_id),
      ]),
    ];
    const providerIds = [...new Set(rows.map(r => r.provider_id))];
    const [users, providers] = await Promise.all([
      userIds.length
        ? this.db.users.findMany({
            where: { id: { in: userIds } },
            select: { id: true, full_name: true, email: true },
          })
        : [],
      providerIds.length
        ? this.db.providers.findMany({
            where: { id: { in: providerIds } },
            select: { id: true, name: true, city: true },
          })
        : [],
    ]);
    const userMap = new Map(users.map(u => [u.id, u]));
    const provMap = new Map(providers.map(p => [p.id, p]));
    return rows.map(r => {
      const customer = userMap.get(r.customer_id);
      const tech = userMap.get(r.technician_user_id);
      const provider = provMap.get(r.provider_id);
      return {
        id: r.id,
        status: r.status,
        customerName: customer?.full_name ?? 'Khách hàng',
        customerEmail: customer?.email ?? '',
        providerName: provider?.name ?? 'Cửa hàng sửa chữa',
        city: r.repair_requests?.city ?? provider?.city ?? '',
        deviceDescription: r.repair_requests?.device_description ?? 'Đơn sửa chữa',
        technicianName: tech?.full_name ?? null,
        finalTotal: linesOf(r.items).length ? asMoney(linesTotal(r.items)) : null,
        createdAt: r.created_at,
      };
    });
  }

  async listServicePrices(providerId?: string) {
    const rows = await this.db.service_prices.findMany({
      where: providerId ? { provider_id: providerId } : {},
      include: {
        providers: { select: { id: true, name: true, city: true, status: true } },
        categories: { select: { code: true, name: true } },
      },
      orderBy: [{ provider_id: 'asc' }, { service_name: 'asc' }],
      take: 300,
    });
    return rows.map(sp => ({
      id: sp.id,
      providerId: sp.provider_id,
      providerName: sp.providers.name,
      city: sp.providers.city,
      categoryCode: sp.categories?.code ?? null,
      categoryName: sp.categories?.name ?? null,
      serviceName: sp.service_name,
      laborMin: asMoney(sp.labor_min),
      laborMax: asMoney(sp.labor_max),
      inspectionFee: asMoney(sp.inspection_fee),
      approved: Boolean(sp.approved_at),
      sourceRef: sp.source_ref,
    }));
  }

  async createFault(adminId: string, dto: CreateFaultDto) {
    return withActor(this.db, adminId, tx => tx.faults.create({
      data: { category: dto.category.trim(), code: dto.code.trim(), name: dto.name.trim() },
    })).catch(e => mapDbError(e, 'Mã lỗi đã tồn tại'));
  }

  async createFaultPartMapping(adminId: string, dto: CreateFaultPartMappingDto) {
    return withActor(this.db, adminId, async tx => {
      const code = await this.partCode(tx, dto.categoryId);
      const sourceRef = dto.sourceRef.trim();
      const count = await tx.$executeRaw`UPDATE faults SET parts=parts || jsonb_build_object(${code}::text, ${sourceRef}::text) WHERE id=${dto.faultId}::uuid`;
      if (!count) throw new NotFoundException('Không tìm thấy lỗi');
      return { faultId: dto.faultId, categoryId: dto.categoryId, sourceRef };
    });
  }

  async removeFaultPartMapping(adminId: string, faultId: string, categoryId: string) {
    return withActor(this.db, adminId, async tx => {
      const code = await this.partCode(tx, categoryId);
      const count = await tx.$executeRaw`UPDATE faults SET parts=parts - ${code}::text WHERE id=${faultId}::uuid AND parts ? ${code}::text`;
      if (!count) throw new NotFoundException('Lỗi này chưa gắn với nhóm linh kiện đó');
      return { faultId, categoryId, removed: true };
    });
  }

  private async partCode(tx: Tx, categoryId: string) {
    const category = await tx.categories.findUnique({ where: { id: categoryId } });
    if (!category) throw new NotFoundException('Không tìm thấy nhóm linh kiện');
    return category.code;
  }

  async knowledgeDetail(id: string) {
    const doc = await this.db.knowledge_documents.findUnique({
      where: { id },
    });
    if (!doc) throw new NotFoundException('Không tìm thấy tài liệu tri thức');
    return doc;
  }

  async listKnowledgeDocuments(status?: string, page = 1) {
    if (!Number.isInteger(page) || page < 1 || page > 100000) throw new BadRequestException('Trang không hợp lệ');
    const docs = await this.db.knowledge_documents.findMany({
      where: status ? { status } : {},
      omit: { content: true },
      // Drafts written for review (VI-…) come before the raw KAGGLE-… imports.
      orderBy: [{ code: status === 'draft' ? 'desc' : 'asc' }, { version: 'desc' }],
      skip: (page - 1) * 200, take: 200,
    });
    return docs.map(d => ({
      id: d.id, code: d.code, title: d.title, version: d.version, sourceUrl: d.source_url,
      metadata: d.metadata, isDemo: d.is_demo, status: d.status, reviewedAt: d.reviewed_at,
    }));
  }

  async createKnowledgeDocument(adminId: string, dto: CreateKnowledgeDocumentDto) {
    return withActor(this.db, adminId, async tx => {
      const doc = await tx.knowledge_documents.create({
        data: {
          code: dto.code.trim(), title: dto.title.trim(), version: dto.version.trim(),
          source_url: dto.sourceUrl.trim(),
          metadata: (dto.metadata ?? {}) as Prisma.InputJsonValue,
          is_demo: Boolean(dto.isDemo),
          status: 'draft', content: dto.content.trim(),
        },
      });
      return { id: doc.id, code: doc.code, version: doc.version, status: doc.status };
    }).catch(e => mapDbError(e, 'Tài liệu tri thức với mã và phiên bản này đã tồn tại'));
  }

  async moderateKnowledgeDocument(adminId: string, docId: string, status: 'approved' | 'archived') {
    const result = await withActor(this.db, adminId, async tx => {
      const existing = await tx.knowledge_documents.findUnique({ where: { id: docId } });
      if (!existing) throw new NotFoundException('Không tìm thấy tài liệu tri thức');
      const now = new Date();
      const updated = await tx.knowledge_documents.update({
        where: { id: docId },
        data: {
          status,
          ...(status === 'approved' ? { reviewed_by: adminId, reviewed_at: now } : {}),
        },
      });
      return { id: updated.id, status: updated.status, reviewedAt: updated.reviewed_at };
    });
    if (status !== 'approved') return result;
    // Semantic search only sees embedded text. Approval stands even when Gemini is unavailable.
    return { ...result, searchable: await this.embedKnowledge(docId).catch(() => false) };
  }

  private async embedKnowledge(docId: string) {
    const url = process.env.AI_SERVICE_URL;
    const token = process.env.AI_INTERNAL_TOKEN;
    const doc = await this.db.knowledge_documents.findUniqueOrThrow({ where: { id: docId }, select: { content: true, embedding_model: true } });
    if (doc.embedding_model) return true;
    if (!url || !token) return false;
    const response = await fetch(url + '/internal/embed', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Service-Token': token },
      body: JSON.stringify({ texts: [doc.content.slice(0, 16000)] }), signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) return false;
    const { model, embeddings } = await response.json() as { model: string; embeddings: number[][] };
    const [vector] = Array.isArray(embeddings) ? embeddings : [];
    if (typeof model !== 'string' || embeddings.length !== 1
      || !Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite)) return false;
    // pgvector is optional: the column is real[] where the extension is not installed.
    const [column] = await this.db.$queryRaw<{ type: string }[]>`
      SELECT format_type(atttypid, NULL) AS type FROM pg_attribute
      WHERE attrelid='knowledge_documents'::regclass AND attname='embedding'`;
    await (column.type.endsWith('vector')
      ? this.db.$executeRaw`UPDATE knowledge_documents SET embedding=${JSON.stringify(vector)}::vector, embedding_model=${model} WHERE id=${docId}::uuid`
      : this.db.$executeRaw`UPDATE knowledge_documents SET embedding=${vector}::real[], embedding_model=${model} WHERE id=${docId}::uuid`);
    return true;
  }

  async auditLogs(query: AuditQueryDto) {
    const rows = await this.db.audit_logs.findMany({
      where: {
        ...(query.kind ? { entity: { in: auditEntities(query.kind) } } : {}),
        ...(query.actorId ? { actor_id: query.actorId } : {}),
      },
      include: { users: { select: { full_name: true } } },
      orderBy: { created_at: 'desc' },
      take: query.limit,
    });
    return auditView(this.db, rows);
  }

  /**
   * Activity per Vietnam calendar day. Revenue counts a job on the day it was completed, which only
   * the audit log records. Totals cover the period and the one before it, for comparison.
   */
  async trends(days: number) {
    const [rows, statuses, faults] = await Promise.all([
      this.db.$queryRaw<{
        date: string; orders: number; repairs: number; analyses: number;
        parts_revenue: bigint; repair_revenue: bigint;
      }[]>`
        WITH span AS (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS today),
        days AS (SELECT generate_series(today - ${days * 2 - 1}::int, today, interval '1 day')::date AS day FROM span),
        since AS (SELECT min(day)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AS at FROM days),
        done AS (
          SELECT DISTINCT ON (l.entity, l.after_values->>'id') l.entity, (l.after_values->>'id')::uuid AS id,
                 (l.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day
          FROM audit_logs l, since
          WHERE l.entity IN ('orders','repair_orders') AND l.created_at >= since.at
            AND l.after_values->>'status'='completed' AND l.before_values->>'status' IS DISTINCT FROM 'completed'
          ORDER BY l.entity, l.after_values->>'id', l.created_at
        ),
        parts AS (
          SELECT d.day, sum(o.shipping_fee - o.discount + (
            SELECT coalesce(sum(i.unit_price * i.quantity), 0) FROM order_items i WHERE i.order_id=o.id))::bigint AS total
          FROM done d JOIN orders o ON o.id=d.id WHERE d.entity='orders' AND o.status='completed'
            AND EXISTS (SELECT FROM payments p WHERE p.checkout_group_id=o.checkout_group_id AND p.status IN ('paid','refund_pending'))
          GROUP BY 1
        ),
        work AS (
          SELECT d.day, sum(lines_total(o.items))::bigint AS total
          FROM done d JOIN repair_orders o ON o.id=d.id WHERE d.entity='repair_orders' GROUP BY 1
        ),
        made AS (
          SELECT 'orders' AS kind, (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, count(*)::int AS n
            FROM orders, since WHERE created_at >= since.at GROUP BY 2
          UNION ALL SELECT 'repairs', (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, count(*)::int
            FROM repair_orders, since WHERE created_at >= since.at GROUP BY 2
          UNION ALL SELECT 'analyses', (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, count(*)::int
            FROM ai_analyses, since WHERE created_at >= since.at GROUP BY 2
        )
        SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
          coalesce((SELECT n FROM made m WHERE m.day=d.day AND kind='orders'), 0) AS orders,
          coalesce((SELECT n FROM made m WHERE m.day=d.day AND kind='repairs'), 0) AS repairs,
          coalesce((SELECT n FROM made m WHERE m.day=d.day AND kind='analyses'), 0) AS analyses,
          coalesce(p.total, 0) AS parts_revenue, coalesce(w.total, 0) AS repair_revenue
        FROM days d LEFT JOIN parts p USING (day) LEFT JOIN work w USING (day) ORDER BY d.day`,
      this.db.$queryRaw<{ kind: string; status: string; count: number }[]>`
        WITH since AS (SELECT ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - ${days - 1}::int)::timestamp
          AT TIME ZONE 'Asia/Ho_Chi_Minh' AS at)
        SELECT 'orders' AS kind, status, count(*)::int AS count FROM orders, since WHERE created_at >= since.at GROUP BY 2
        UNION ALL
        SELECT 'repairs', status, count(*)::int FROM repair_orders, since WHERE created_at >= since.at GROUP BY 2
        ORDER BY 3 DESC, 2`,
      this.db.$queryRaw<{ name: string; count: number }[]>`
        SELECT f.name, count(DISTINCT a.id)::int AS count
        FROM ai_analyses a, jsonb_array_elements(a.recommendations) r JOIN faults f ON f.id=(r->>'fault_id')::uuid
        WHERE a.created_at >= ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - ${days - 1}::int)::timestamp
          AT TIME ZONE 'Asia/Ho_Chi_Minh'
        GROUP BY f.id, f.name ORDER BY 2 DESC, 1 LIMIT 6`,
    ]);
    const daily = rows.map(r => ({
      date: r.date, orders: r.orders, repairs: r.repairs, analyses: r.analyses,
      partsRevenue: asMoney(r.parts_revenue) ?? 0, repairRevenue: asMoney(r.repair_revenue) ?? 0,
    }));
    const sum = (part: typeof daily) => part.reduce((t, d) => ({
      orders: t.orders + d.orders, repairs: t.repairs + d.repairs, analyses: t.analyses + d.analyses,
      revenue: t.revenue + d.partsRevenue + d.repairRevenue,
    }), { orders: 0, repairs: 0, analyses: 0, revenue: 0 });
    return {
      days, daily: daily.slice(-days), totals: sum(daily.slice(-days)), previous: sum(daily.slice(0, -days)),
      statuses: {
        orders: statuses.filter(s => s.kind === 'orders').map(({ status, count }) => ({ status, count })),
        repairs: statuses.filter(s => s.kind === 'repairs').map(({ status, count }) => ({ status, count })),
      },
      topFaults: faults,
    };
  }

  async listRefunds() {
    const rows = await this.db.payment_transactions.findMany({
      where: { kind: 'refund' },
      include: { payments: { include: {
        checkout_groups: { include: { orders: { include: { providers: { select: { name: true } } } } } },
        repair_orders: true,
      } } },
      orderBy: { received_at: 'desc' },
      take: 200,
    });
    const providerIds = rows.map(r => r.payments.repair_orders?.provider_id).filter((id): id is string => Boolean(id));
    const shops = new Map((await this.db.providers.findMany({
      where: { id: { in: providerIds } }, select: { id: true, name: true },
    })).map(p => [p.id, p.name]));
    return rows.map(r => {
      const repair = r.payments.repair_orders;
      const orders = r.payments.checkout_groups?.orders ?? [];
      return {
        id: r.id, paymentId: r.payment_id, reference: r.provider_transaction_id, amount: asMoney(r.amount), reason: r.reason,
        status: r.status, createdAt: r.received_at, method: r.payments.method, paid: asMoney(r.payments.amount),
        refunded: asMoney(r.payments.refunded), orderIds: orders.map(o => o.id), repairOrderId: repair?.id ?? null,
        shops: repair ? [shops.get(repair.provider_id) ?? ''] : orders.map(o => o.providers.name),
      };
    });
  }

  async stats() {
    const [
      users, providersVerified, providersPending, productsPublished, productsPending,
      orders, repairOrders, openDisputes, knowledgeApproved, knowledgeDraft,
    ] = await Promise.all([
      this.db.users.count(),
      this.db.providers.count({ where: { status: 'verified' } }),
      this.db.providers.count({ where: { status: 'pending' } }),
      this.db.products.count({ where: { status: 'published' } }),
      this.db.products.count({ where: { status: 'pending' } }),
      this.db.orders.count(),
      this.db.repair_orders.count(),
      this.db.claims.count({ where: { kind: 'dispute', status: { in: ['open', 'investigating'] } } }),
      this.db.knowledge_documents.count({ where: { status: 'approved' } }),
      this.db.knowledge_documents.count({ where: { status: 'draft' } }),
    ]);
    return {
      users, providers: { verified: providersVerified, pending: providersPending },
      products: { published: productsPublished, pending: productsPending },
      orders, repairOrders, openDisputes,
      knowledgeDocuments: { approved: knowledgeApproved, draft: knowledgeDraft },
    };
  }
}
