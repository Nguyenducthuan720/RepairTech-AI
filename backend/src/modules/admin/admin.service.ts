import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, mapDbError, withActor } from '../../middleware/transaction.helper';
import { dropMember, isAdmin, lockAccess, setMember, setTechnician, stopTechnician, syncShopRoles } from '../providers/staff';
import { auditEntity, auditView } from './audit-view';
import { InventoryGateway } from '../platform/inventory.gateway';
import { NotificationsService } from '../notifications/notifications.module';
import {
  AssignShopDto, AuditQueryDto, CreateBrandDto, CreateDeviceModelDto, CreateFaultCategoryDto,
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
      include: { seller_profiles: true, service_profiles: true },
      orderBy: { created_at: 'desc' },
    });
    return rows.map(p => ({
      id: p.id, name: p.name, city: p.city, addressLine: p.address_line,
      status: p.status, isDemo: p.is_demo, verifiedAt: p.verified_at,
      isSeller: Boolean(p.seller_profiles), isServiceProvider: Boolean(p.service_profiles),
      createdAt: p.created_at,
    }));
  }

  async moderateProvider(adminId: string, providerId: string, action: 'verified' | 'rejected' | 'suspended') {
    return withActor(this.db, adminId, async tx => {
      const provider = await tx.providers.findUnique({
        where: { id: providerId },
        include: {
          seller_profiles: true,
          service_profiles: { include: { technicians: true } },
          provider_members: { where: { active: true } },
        },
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
        const roles = await tx.roles.findMany({
          where: { code: { in: ['seller', 'service_provider', 'technician'] } },
        });
        const roleId = new Map(roles.map(r => [r.code, r.id]));
        for (const m of provider.provider_members) {
          if (provider.seller_profiles && roleId.get('seller')) {
            await tx.user_roles.upsert({
              where: { user_id_role_id: { user_id: m.user_id, role_id: roleId.get('seller')! } },
              update: {},
              create: { user_id: m.user_id, role_id: roleId.get('seller')! },
            });
          }
          if (provider.service_profiles && roleId.get('service_provider')) {
            await tx.user_roles.upsert({
              where: { user_id_role_id: { user_id: m.user_id, role_id: roleId.get('service_provider')! } },
              update: {},
              create: { user_id: m.user_id, role_id: roleId.get('service_provider')! },
            });
          }
          await this.notifications.notify(
            m.user_id, 'provider_verified',
            `Đơn vị "${provider.name}" đã được xác minh và kích hoạt.`,
            providerId, tx,
          );
        }
        for (const t of provider.service_profiles?.technicians ?? []) {
          if (t.active && roleId.get('technician')) {
            await tx.user_roles.upsert({
              where: { user_id_role_id: { user_id: t.user_id, role_id: roleId.get('technician')! } },
              update: {},
              create: { user_id: t.user_id, role_id: roleId.get('technician')! },
            });
          }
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
        ...(status ? { status } : {}),
        ...(term ? { OR: [{ email: like }, { full_name: like }, { phone: like }] } : {}),
      },
      select: {
        id: true, email: true, full_name: true, phone: true, status: true, created_at: true,
        user_roles: { select: { roles: { select: { code: true } } } },
        provider_members: {
          where: { active: true },
          select: {
            provider_id: true, member_role: true, providers: { select: { name: true } }, technicians: { select: { active: true } },
          },
        },
      },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
    return rows.map(u => ({
      id: u.id, email: u.email, fullName: u.full_name, phone: u.phone,
      status: u.status, roles: u.user_roles.map(r => r.roles.code), createdAt: u.created_at,
      shops: u.provider_members.map(m => ({
        providerId: m.provider_id, name: m.providers.name,
        position: m.member_role === 'staff' && [m.technicians].flat().some(t => t?.active) ? 'technician' : m.member_role,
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
      const role = await tx.roles.findUniqueOrThrow({ where: { code: 'admin' } });
      if (enabled) {
        if (target.status !== 'active') throw new ConflictException('Chỉ cấp quyền cho tài khoản đang hoạt động');
        if (await tx.provider_members.count({ where: { user_id: userId, active: true } })) {
          throw new ConflictException('Tài khoản này đang là người của cửa hàng. Hãy gỡ khỏi cửa hàng trước khi cấp quyền quản trị');
        }
        await tx.user_roles.createMany({ data: [{ user_id: userId, role_id: role.id }], skipDuplicates: true });
      } else {
        await tx.user_roles.deleteMany({ where: { user_id: userId, role_id: role.id } });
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
        `Bạn đã được thêm làm ${position === 'manager' ? 'quản lý' : 'kỹ thuật viên'} của ${provider.name}.`, providerId, tx);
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
      include: {
        brands: true, categories: true,
        seller_profiles: { include: { providers: { select: { name: true, status: true, is_demo: true } } } },
      },
      orderBy: [{ status: 'desc' }, { created_at: 'asc' }, { id: 'asc' }],
      take: 100, skip: (page - 1) * 100,
    });
    return rows.map(p => ({
      id: p.id, sku: p.sku, name: p.name, status: p.status, price: asMoney(p.price),
      imageUrl: p.image_url, isDemo: p.seller_profiles.providers.is_demo,
      warrantyMonths: p.warranty_months, brand: p.brands.name, category: p.categories.code,
      seller: p.seller_profiles.providers.name, sellerStatus: p.seller_profiles.providers.status,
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

  async createBrand(adminId: string, dto: CreateBrandDto) {
    return withActor(this.db, adminId, async tx => {
      return tx.brands.create({ data: { name: dto.name.trim() } });
    }).catch(e => mapDbError(e, 'Thương hiệu đã tồn tại'));
  }

  async createDeviceModel(adminId: string, dto: CreateDeviceModelDto) {
    return withActor(this.db, adminId, async tx => {
      const created = await tx.device_models.create({
        data: {
          device_type_id: dto.deviceTypeId, brand_id: dto.brandId,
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
    const rows = await this.db.faults.findMany({
      include: { fault_categories: true, fault_part_mappings: { include: { categories: true } } },
      orderBy: { code: 'asc' },
    });
    return rows.map(f => ({
      id: f.id, code: f.code, name: f.name, category: f.fault_categories.name,
      partCategories: f.fault_part_mappings.map(m => ({
        categoryId: m.category_id, code: m.categories.code, name: m.categories.name, sourceRef: m.source_ref,
      })),
    }));
  }

  async listFaultCategories() {
    const rows = await this.db.fault_categories.findMany({ orderBy: { name: 'asc' } });
    return rows.map(c => ({ id: c.id, name: c.name }));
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
          { device_models: { brands: { name: { contains: term, mode: 'insensitive' } } } },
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
          device_models: { include: { brands: true, device_types: true } },
          products: { include: { categories: true, brands: true } },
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
        deviceType: r.device_models.device_types.code,
        deviceBrand: r.device_models.brands.name,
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
        seller_profiles: { include: { providers: { select: { name: true, city: true } } } },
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
        sellerName: o.seller_profiles.providers.name,
        sellerCity: o.seller_profiles.providers.city,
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
        appointments: { select: { technician_user_id: true, start_at: true } },
        repair_order_items: { select: { unit_price: true, quantity: true } },
      },
      orderBy: { created_at: 'desc' },
      take,
    });
    const userIds = [
      ...new Set([
        ...rows.map(r => r.customer_id),
        ...rows.map(r => r.appointments?.technician_user_id).filter((id): id is string => Boolean(id)),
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
      const tech = r.appointments?.technician_user_id ? userMap.get(r.appointments.technician_user_id) : null;
      const provider = provMap.get(r.provider_id);
      const sum = r.repair_order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
      return {
        id: r.id,
        status: r.status,
        customerName: customer?.full_name ?? 'Khách hàng',
        customerEmail: customer?.email ?? '',
        providerName: provider?.name ?? 'Cửa hàng sửa chữa',
        city: r.repair_requests?.city ?? provider?.city ?? '',
        deviceDescription: r.repair_requests?.device_description ?? 'Đơn sửa chữa',
        technicianName: tech?.full_name ?? null,
        finalTotal: r.repair_order_items.length ? asMoney(sum) : null,
        createdAt: r.created_at,
      };
    });
  }

  async listServicePrices(providerId?: string) {
    const rows = await this.db.service_prices.findMany({
      where: providerId ? { provider_id: providerId } : {},
      include: {
        service_profiles: { include: { providers: { select: { id: true, name: true, city: true, status: true } } } },
        categories: { select: { code: true, name: true } },
      },
      orderBy: [{ provider_id: 'asc' }, { service_name: 'asc' }],
      take: 300,
    });
    return rows.map(sp => ({
      id: sp.id,
      providerId: sp.provider_id,
      providerName: sp.service_profiles.providers.name,
      city: sp.service_profiles.providers.city,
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

  async createFaultCategory(adminId: string, dto: CreateFaultCategoryDto) {
    return withActor(this.db, adminId, tx => tx.fault_categories.create({ data: { name: dto.name.trim() } }))
      .catch(e => mapDbError(e, 'Nhóm lỗi đã tồn tại'));
  }

  async createFault(adminId: string, dto: CreateFaultDto) {
    return withActor(this.db, adminId, tx => tx.faults.create({
      data: { fault_category_id: dto.faultCategoryId, code: dto.code.trim(), name: dto.name.trim() },
    })).catch(e => mapDbError(e, 'Mã lỗi đã tồn tại'));
  }

  async createFaultPartMapping(adminId: string, dto: CreateFaultPartMappingDto) {
    return withActor(this.db, adminId, tx => tx.fault_part_mappings.upsert({
      where: { fault_id_category_id: { fault_id: dto.faultId, category_id: dto.categoryId } },
      update: { source_ref: dto.sourceRef.trim() },
      create: { fault_id: dto.faultId, category_id: dto.categoryId, source_ref: dto.sourceRef.trim() },
    })).catch(e => mapDbError(e, 'Không thể ánh xạ lỗi với nhóm linh kiện'));
  }

  async removeFaultPartMapping(adminId: string, faultId: string, categoryId: string) {
    return withActor(this.db, adminId, async tx => {
      const { count } = await tx.fault_part_mappings.deleteMany({ where: { fault_id: faultId, category_id: categoryId } });
      if (!count) throw new NotFoundException('Lỗi này chưa gắn với nhóm linh kiện đó');
      return { faultId, categoryId, removed: true };
    });
  }

  async knowledgeDetail(id: string) {
    const doc = await this.db.knowledge_documents.findUnique({
      where: { id },
      include: { knowledge_chunks: {
        orderBy: { chunk_no: 'asc' }, select: { chunk_no: true, content: true, embedding_model: true },
      } },
    });
    if (!doc) throw new NotFoundException('Không tìm thấy tài liệu tri thức');
    return doc;
  }

  async listKnowledgeDocuments(status?: string, page = 1) {
    if (!Number.isInteger(page) || page < 1 || page > 100000) throw new BadRequestException('Trang không hợp lệ');
    const docs = await this.db.knowledge_documents.findMany({
      where: status ? { status } : {},
      include: { _count: { select: { knowledge_chunks: true } } },
      // Drafts written for review (VI-…) come before the raw KAGGLE-… imports.
      orderBy: [{ code: status === 'draft' ? 'desc' : 'asc' }, { version: 'desc' }],
      skip: (page - 1) * 200, take: 200,
    });
    return docs.map(d => ({
      id: d.id, code: d.code, title: d.title, version: d.version, sourceUrl: d.source_url,
      metadata: d.metadata, isDemo: d.is_demo, status: d.status, reviewedAt: d.reviewed_at,
      chunkCount: d._count.knowledge_chunks,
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
          status: 'draft',
        },
      });
      await tx.knowledge_chunks.createMany({
        data: dto.chunks.map((content, chunk_no) => ({ doc_id: doc.id, chunk_no, content: content.trim() })),
      });
      return { id: doc.id, code: doc.code, version: doc.version, status: doc.status, chunkCount: dto.chunks.length };
    }).catch(e => mapDbError(e, 'Tài liệu tri thức với mã và phiên bản này đã tồn tại'));
  }

  async moderateKnowledgeDocument(adminId: string, docId: string, status: 'approved' | 'archived') {
    const result = await withActor(this.db, adminId, async tx => {
      const existing = await tx.knowledge_documents.findUnique({ where: { id: docId } });
      if (!existing) throw new NotFoundException('Không tìm thấy tài liệu tri thức');
      const now = new Date();
      if (status === 'approved' && !await tx.knowledge_chunks.count({ where: { doc_id: docId } })) {
        throw new BadRequestException('Không thể duyệt tài liệu trống');
      }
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
    const pending = await this.db.knowledge_chunks.findMany({
      where: { doc_id: docId, embedding_model: null }, select: { id: true, content: true }, orderBy: { chunk_no: 'asc' },
    });
    if (!pending.length) return true;
    if (!url || !token) return false;
    // pgvector is optional: the column is real[] where the extension is not installed.
    const [column] = await this.db.$queryRaw<{ type: string }[]>`
      SELECT format_type(atttypid, NULL) AS type FROM pg_attribute
      WHERE attrelid='knowledge_chunks'::regclass AND attname='embedding'`;
    for (let i = 0; i < pending.length; i += 32) {
      const batch = pending.slice(i, i + 32);
      const response = await fetch(url + '/internal/embed', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Service-Token': token },
        body: JSON.stringify({ texts: batch.map(c => c.content.slice(0, 16000)) }), signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) return false;
      const { model, embeddings } = await response.json() as { model: string; embeddings: number[][] };
      if (typeof model !== 'string' || !Array.isArray(embeddings) || embeddings.length !== batch.length
        || !embeddings.every(v => Array.isArray(v) && v.length && v.every(Number.isFinite))) return false;
      await this.db.$transaction(batch.map((chunk, n) => column.type.endsWith('vector')
        ? this.db.$executeRaw`UPDATE knowledge_chunks SET embedding=${JSON.stringify(embeddings[n])}::vector, embedding_model=${model} WHERE id=${chunk.id}::uuid`
        : this.db.$executeRaw`UPDATE knowledge_chunks SET embedding=${embeddings[n]}::real[], embedding_model=${model} WHERE id=${chunk.id}::uuid`));
    }
    return true;
  }

  async auditLogs(query: AuditQueryDto) {
    const rows = await this.db.audit_logs.findMany({
      where: {
        ...(query.kind ? { entity: auditEntity(query.kind) } : {}),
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
          FROM done d JOIN orders o ON o.id=d.id WHERE d.entity='orders'
            AND EXISTS (SELECT FROM payments p WHERE p.checkout_group_id=o.checkout_group_id AND p.status IN ('paid','refund_pending'))
          GROUP BY 1
        ),
        work AS (
          SELECT d.day, sum(i.unit_price * i.quantity)::bigint AS total
          FROM done d JOIN repair_order_items i ON i.repair_order_id=d.id WHERE d.entity='repair_orders' GROUP BY 1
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
        SELECT f.name, count(DISTINCT r.analysis_id)::int AS count
        FROM ai_recommendations r JOIN faults f ON f.id=r.fault_id JOIN ai_analyses a ON a.id=r.analysis_id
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
    const rows = await this.db.refunds.findMany({
      include: { payments: { include: {
        checkout_groups: { include: { orders: { include: { seller_profiles: { include: { providers: { select: { name: true } } } } } } } },
        repair_orders: true,
      } } },
      orderBy: { created_at: 'desc' },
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
        id: r.id, paymentId: r.payment_id, reference: r.reference, amount: asMoney(r.amount), reason: r.reason,
        status: r.status, createdAt: r.created_at, method: r.payments.method, paid: asMoney(r.payments.amount),
        refunded: asMoney(r.payments.refunded), orderIds: orders.map(o => o.id), repairOrderId: repair?.id ?? null,
        shops: repair ? [shops.get(repair.provider_id) ?? ''] : orders.map(o => o.seller_profiles.providers.name),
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
      this.db.disputes.count({ where: { status: { in: ['open', 'investigating'] } } }),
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
