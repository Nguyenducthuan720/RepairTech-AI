import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, assertProviderMember, mapDbError, withActor } from '../../middleware/transaction.helper';
import { linesTotal } from '../../middleware/lines';
import { dropMember, setMember, setTechnician, syncShopRoles } from './staff';
import { isOpenOn, SLOT_STEP_MINUTES, shopHours } from '../repair/booking-window';
import {
  AddMemberDto, AddTechnicianDto, CreateServicePriceDto, ProviderQueryDto,
  RegisterProviderDto, ServicesCatalogQueryDto, SlotsQueryDto, UpdateProviderDto, UpdateServicePriceDto,
} from './providers.dto';

/** Where and for how much the shop fetches devices. No areas means it does not (BR-103). */
const pickupOf = (p: { pickup_areas: string[]; pickup_fee: bigint; pickup_free_from: bigint | null }) =>
  ({ areas: p.pickup_areas, fee: asMoney(p.pickup_fee) ?? 0, freeFrom: asMoney(p.pickup_free_from) });

@Injectable()
export class ProvidersService {
  constructor(private readonly db: PrismaService) {}

  async listPublic(query: ProviderQueryDto) {
    const rows = await this.db.providers.findMany({
      where: {
        status: 'verified',
        ...(query.city ? { city: { contains: query.city.trim(), mode: 'insensitive' } } : {}),
        ...(query.type === 'seller' ? { is_seller: true } : {}),
        ...(query.type === 'service' ? { is_service: true } : {}),
        ...(query.specialty ? { specialties: { has: query.specialty.trim() } } : {}),
      },
      include: { _count: { select: { provider_members: { where: { technician_active: true } } } } },
      orderBy: [{ is_demo: 'asc' }, { name: 'asc' }],
    });
    return rows.map(p => ({
      id: p.id, name: p.name, city: p.city, addressLine: p.address_line,
      status: p.status, isDemo: p.is_demo, hotline: p.hotline,
      isSeller: p.is_seller,
      isServiceProvider: p.is_service,
      returnPolicy: p.return_policy,
      specialties: p.specialties,
      openingHours: p.opening_hours, pickup: pickupOf(p),
      activeTechnicianCount: p._count.provider_members,
    }));
  }

  async mine(userId: string) {
    const rows = await this.db.provider_members.findMany({
      where: { user_id: userId, active: true },
      include: { providers: true },
    });
    return rows.map(m => ({
      providerId: m.provider_id,
      memberRole: m.member_role,
      name: m.providers.name,
      city: m.providers.city,
      addressLine: m.providers.address_line,
      status: m.providers.status,
      isSeller: m.providers.is_seller,
      isServiceProvider: m.providers.is_service,
      isTechnician: m.technician_active,
    }));
  }

  async detail(id: string) {
    const p = await this.db.providers.findFirst({
      where: { id, status: 'verified' },
      include: {
        provider_members: { where: { technician_active: true }, include: { users: { select: { full_name: true } } } },
        service_prices: { where: { approved_at: { not: null } }, include: { categories: true }, orderBy: { service_name: 'asc' } },
      },
    });
    if (!p) throw new NotFoundException('Không tìm thấy đơn vị cung cấp');
    return {
      id: p.id, name: p.name, city: p.city, addressLine: p.address_line, isDemo: p.is_demo,
      hotline: p.hotline, position: p.latitude !== null && p.longitude !== null ? { latitude: p.latitude, longitude: p.longitude } : null,
      isSeller: p.is_seller,
      isServiceProvider: p.is_service,
      returnPolicy: p.return_policy,
      specialties: p.specialties,
      openingHours: p.opening_hours, pickup: pickupOf(p),
      technicians: p.provider_members.map(t => ({
        id: t.technician_id, userId: t.user_id, fullName: t.users.full_name, skills: t.skills,
      })),
      servicePrices: p.service_prices.map(s => ({
        id: s.id, categoryCode: s.categories?.code ?? null, categoryName: s.categories?.name ?? null,
        serviceName: s.service_name, laborMin: asMoney(s.labor_min), laborMax: asMoney(s.labor_max),
        inspectionFee: asMoney(s.inspection_fee), sourceRef: s.source_ref, updatedAt: s.updated_at,
      })),
    };
  }

  async register(userId: string, dto: RegisterProviderDto) {
    if (!dto.isSeller && !dto.isServiceProvider) {
      throw new BadRequestException('Phải chọn ít nhất một loại hình: nhà bán hoặc đơn vị sửa chữa');
    }
    return withActor(this.db, userId, async tx => {
      const provider = await tx.providers.create({
        data: {
          name: dto.name.trim(), city: dto.city.trim(), address_line: dto.addressLine.trim(),
          status: 'pending', is_seller: Boolean(dto.isSeller), is_service: Boolean(dto.isServiceProvider),
          ...(dto.isSeller ? { return_policy: dto.returnPolicy?.trim() ?? null } : {}),
          ...(dto.isServiceProvider ? {
            specialties: dto.specialties ?? [],
            opening_hours: { start: '08:00', end: '18:00', ...dto.openingHours } as Prisma.InputJsonValue,
          } : {}),
        },
      });
      await tx.provider_members.create({
        data: { provider_id: provider.id, user_id: userId, member_role: 'owner', active: true },
      });
      return {
        id: provider.id, name: provider.name, city: provider.city,
        addressLine: provider.address_line, status: provider.status,
        isSeller: Boolean(dto.isSeller), isServiceProvider: Boolean(dto.isServiceProvider),
      };
    });
  }

  async update(userId: string, providerId: string, dto: UpdateProviderDto) {
    if (dto.openingHours && dto.openingHours.end <= dto.openingHours.start) {
      throw new BadRequestException('Giờ đóng cửa phải sau giờ mở cửa');
    }
    return withActor(this.db, userId, async tx => {
      const { providers: shop } = await assertProviderMember(tx, providerId, userId, ['owner', 'manager']);
      const updated = await tx.providers.update({
        where: { id: providerId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
          ...(dto.addressLine !== undefined ? { address_line: dto.addressLine.trim() } : {}),
          ...(dto.hotline !== undefined ? { hotline: dto.hotline.trim() || null } : {}),
          ...(dto.returnPolicy !== undefined && shop.is_seller ? { return_policy: dto.returnPolicy.trim() } : {}),
          ...(dto.specialties !== undefined && shop.is_service ? { specialties: dto.specialties } : {}),
          ...(dto.openingHours !== undefined && shop.is_service ? { opening_hours: { ...dto.openingHours } as Prisma.InputJsonValue } : {}),
          ...(shop.is_service ? {
            ...(dto.pickupAreas !== undefined ? { pickup_areas: [...new Set(dto.pickupAreas.map(a => a.trim()))] } : {}),
            ...(dto.pickupFee !== undefined ? { pickup_fee: dto.pickupFee } : {}),
            ...(dto.pickupFreeFrom !== undefined ? { pickup_free_from: dto.pickupFreeFrom || null } : {}),
          } : {}),
          ...(dto.position ? { latitude: dto.position.latitude, longitude: dto.position.longitude } : {}),
        },
      });
      return { id: updated.id, name: updated.name, city: updated.city, addressLine: updated.address_line, status: updated.status };
    });
  }

  async addMember(actorId: string, providerId: string, dto: AddMemberDto) {
    return withActor(this.db, actorId, async tx => {
      await assertProviderMember(tx, providerId, actorId, ['owner']);
      const target = await tx.users.findFirst({ where: { email: dto.email.toLowerCase(), status: 'active' } });
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản hoạt động với email này');
      const member = await setMember(tx, providerId, target.id, dto.memberRole);
      await syncShopRoles(tx, target.id);
      return { providerId: member.provider_id, userId: member.user_id, memberRole: member.member_role, active: member.active };
    });
  }

  async listMembers(actorId: string, providerId: string) {
    await assertProviderMember(this.db, providerId, actorId, ['owner', 'manager']);
    const rows = await this.db.provider_members.findMany({
      where: { provider_id: providerId, active: true },
      include: { users: { select: { full_name: true, email: true } } },
    });
    const order = ['owner', 'manager', 'staff'];
    return rows.map(m => ({
      userId: m.user_id, fullName: m.users.full_name, email: m.users.email, memberRole: m.member_role,
      isTechnician: m.technician_active, skills: m.technician_active ? m.skills : [],
    })).sort((a, b) => order.indexOf(a.memberRole) - order.indexOf(b.memberRole) || a.fullName.localeCompare(b.fullName, 'vi'));
  }

  /** Access ends at once. Visits already booked with a technician must be settled first (BR-052). */
  async removeMember(actorId: string, providerId: string, userId: string) {
    return withActor(this.db, actorId, async tx => {
      await assertProviderMember(tx, providerId, actorId, ['owner']);
      await dropMember(tx, providerId, userId);
      return { providerId, userId, active: false };
    });
  }

  async addTechnician(actorId: string, providerId: string, dto: AddTechnicianDto) {
    return withActor(this.db, actorId, async tx => {
      await assertProviderMember(tx, providerId, actorId, ['owner', 'manager']);
      const tech = await setTechnician(tx, providerId, dto.userId, dto.skills);
      await syncShopRoles(tx, dto.userId);
      return { id: tech.technician_id, providerId: tech.provider_id, userId: tech.user_id, active: tech.technician_active, skills: tech.skills };
    }).catch(e => mapDbError(e, 'Không thể đăng ký kỹ thuật viên'));
  }

  async createServicePrice(actorId: string, providerId: string, dto: CreateServicePriceDto) {
    if (dto.laborMax < dto.laborMin) throw new BadRequestException('laborMax phải lớn hơn hoặc bằng laborMin');
    return withActor(this.db, actorId, async tx => {
      const { providers: shop } = await assertProviderMember(tx, providerId, actorId, ['owner', 'manager']);
      if (!shop.is_service) throw new ConflictException('Đơn vị chưa có hồ sơ dịch vụ sửa chữa');
      const created = await tx.service_prices.create({
        data: {
          provider_id: providerId, category_id: dto.categoryId ?? null,
          service_name: dto.serviceName.trim(), labor_min: BigInt(dto.laborMin),
          labor_max: BigInt(dto.laborMax), inspection_fee: BigInt(dto.inspectionFee ?? 0),
          source_ref: dto.sourceRef.trim(), approved_at: new Date(),
        },
      });
      return {
        id: created.id, serviceName: created.service_name,
        laborMin: asMoney(created.labor_min), laborMax: asMoney(created.labor_max),
        inspectionFee: asMoney(created.inspection_fee), sourceRef: created.source_ref,
      };
    });
  }

  async updateServicePrice(actorId: string, providerId: string, priceId: string, dto: UpdateServicePriceDto) {
    return withActor(this.db, actorId, async tx => {
      await assertProviderMember(tx, providerId, actorId, ['owner', 'manager']);
      const existing = await tx.service_prices.findFirst({ where: { id: priceId, provider_id: providerId } });
      if (!existing) throw new NotFoundException('Không tìm thấy bảng giá dịch vụ');
      const nextMin = dto.laborMin !== undefined ? BigInt(dto.laborMin) : existing.labor_min;
      const nextMax = dto.laborMax !== undefined ? BigInt(dto.laborMax) : existing.labor_max;
      if (nextMax < nextMin) throw new BadRequestException('laborMax phải lớn hơn hoặc bằng laborMin');
      const updated = await tx.service_prices.update({
        where: { id: priceId },
        data: {
          ...(dto.serviceName !== undefined ? { service_name: dto.serviceName.trim() } : {}),
          labor_min: nextMin,
          labor_max: nextMax,
          ...(dto.inspectionFee !== undefined ? { inspection_fee: BigInt(dto.inspectionFee) } : {}),
          ...(dto.sourceRef !== undefined ? { source_ref: dto.sourceRef.trim() } : {}),
          updated_at: new Date(),
        },
      });
      return {
        id: updated.id, serviceName: updated.service_name,
        laborMin: asMoney(updated.labor_min), laborMax: asMoney(updated.labor_max),
        inspectionFee: asMoney(updated.inspection_fee), sourceRef: updated.source_ref, updatedAt: updated.updated_at,
      };
    });
  }

  /** Public browsable catalog of all repair, maintenance, cleaning, OS/driver & upgrade services. */
  async listServices(query: ServicesCatalogQueryDto) {
    const where: Prisma.service_pricesWhereInput = {
      approved_at: { not: null },
      providers: {
        status: 'verified',
        ...(query.city ? { city: { contains: query.city.trim(), mode: 'insensitive' } } : {}),
      },
      ...(query.q ? { service_name: { contains: query.q.trim(), mode: 'insensitive' } } : {}),
      ...(query.categoryCode ? { categories: { code: { equals: query.categoryCode.trim(), mode: 'insensitive' } } } : {}),
      ...(query.maxPrice !== undefined ? { labor_min: { lte: BigInt(query.maxPrice) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.service_prices.findMany({
        where,
        include: {
          categories: true,
          providers: { select: { id: true, name: true, city: true, address_line: true, is_demo: true } },
        },
        orderBy: [{ labor_min: 'asc' }, { service_name: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.service_prices.count({ where }),
    ]);
    return {
      total, page: query.page, pageSize: query.pageSize,
      items: rows.map(s => ({
        id: s.id,
        serviceName: s.service_name,
        categoryCode: s.categories?.code ?? null,
        categoryName: s.categories?.name ?? 'Dịch vụ kỹ thuật tổng hợp',
        laborMin: asMoney(s.labor_min) ?? 0,
        laborMax: asMoney(s.labor_max) ?? 0,
        inspectionFee: asMoney(s.inspection_fee) ?? 0,
        sourceRef: s.source_ref,
        updatedAt: s.updated_at,
        provider: {
          id: s.providers.id,
          name: s.providers.name,
          city: s.providers.city,
          addressLine: s.providers.address_line,
          isDemo: s.providers.is_demo,
        },
      })),
    };
  }

  /** Operational summary dashboard for verified seller/service provider owners & managers. */
  async dashboard(userId: string, providerId: string) {
    const member = await assertProviderMember(this.db, providerId, userId);
    if (member.providers.status !== 'verified') throw new ForbiddenException('Cửa hàng chưa được xác minh');
    const [orders, repairOrders, lowStock, pendingWarranties, serviceReviews] = await Promise.all([
      this.db.orders.findMany({
        where: { provider_id: providerId },
        include: { order_items: true, checkout_groups: { select: { payments: {
          where: { status: { in: ['paid', 'refund_pending'] } }, select: { id: true }, take: 1,
        } } } },
      }),
      this.db.repair_orders.findMany({
        where: { provider_id: providerId }, select: { status: true, items: true },
      }),
      this.db.$queryRaw<{ id: string; sku: string; name: string; available: number }[]>`
        SELECT id, sku, name, available FROM products
        WHERE provider_id=${providerId}::uuid AND status='published' AND available<=2
        ORDER BY available, name, id`,
      this.db.claims.count({
        where: {
          kind: 'warranty',
          status: 'pending',
          OR: [
            { warranties: { order_items: { provider_id: providerId } } },
            { warranties: { repair_orders: { provider_id: providerId } } },
          ],
        },
      }),
      this.db.reviews.findMany({
        where: { repair_orders: { provider_id: providerId } },
        select: { rating: true },
      }),
    ]);

    const ordersByStatus: Record<string, number> = {};
    let completedPartsRevenue = 0n;
    for (const o of orders) {
      ordersByStatus[o.status] = (ordersByStatus[o.status] ?? 0) + 1;
      // Goods handed over but not yet paid for are not revenue (BR-042).
      if (o.status === 'completed' && o.checkout_groups.payments.length) {
        completedPartsRevenue += o.order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), o.shipping_fee - o.discount);
      }
    }
    const repairsByStatus: Record<string, number> = {};
    let completedRepairRevenue = 0n;
    for (const ro of repairOrders) {
      repairsByStatus[ro.status] = (repairsByStatus[ro.status] ?? 0) + 1;
      if (ro.status === 'completed') {
        completedRepairRevenue += linesTotal(ro.items);
      }
    }
    const avgRating = serviceReviews.length
      ? Number((serviceReviews.reduce((s, r) => s + r.rating, 0) / serviceReviews.length).toFixed(2))
      : null;

    // Staff run the counter but do not see what the shop earns (BR-073).
    const revenue = (total: bigint) => member.member_role === 'staff' ? null : asMoney(total) ?? 0;
    return {
      providerId,
      orders: { total: orders.length, byStatus: ordersByStatus, completedRevenueVnd: revenue(completedPartsRevenue) },
      repairs: { total: repairOrders.length, byStatus: repairsByStatus, completedRevenueVnd: revenue(completedRepairRevenue) },
      lowStockAlerts: lowStock,
      pendingWarrantyClaims: pendingWarranties,
      serviceRating: { count: serviceReviews.length, average: avgRating },
    };
  }

  async slots(providerId: string, query: SlotsQueryDto) {
    const provider = await this.db.providers.findFirst({
      where: { id: providerId, status: 'verified' },
      include: {
        provider_members: {
          where: { active: true, technician_active: true, ...(query.technicianId ? { technician_id: query.technicianId } : {}) },
          include: { users: { select: { full_name: true } } },
        },
      },
    });
    if (!provider?.is_service) throw new NotFoundException('Không tìm thấy đơn vị sửa chữa đã xác minh');
    const techs = provider.provider_members;
    const hours = shopHours(provider.opening_hours);
    // The shop's own working day in Asia/Ho_Chi_Minh (+07:00).
    const midnight = new Date(`${query.date}T00:00:00+07:00`);
    if (Number.isNaN(midnight.getTime())) throw new BadRequestException('Ngày không hợp lệ');
    const closed = !isOpenOn(hours, query.date);
    if (closed || !techs.length) return { date: query.date, durationMinutes: query.durationMinutes, closed, slots: [] };
    const dayStart = new Date(midnight.getTime() + hours.open * 60_000);
    const dayEnd = new Date(midnight.getTime() + hours.close * 60_000);

    const busy = await this.db.repair_orders.findMany({
      where: {
        technician_user_id: { in: techs.map(t => t.user_id) },
        visit_status: { in: ['scheduled', 'in_progress'] },
        start_at: { lt: dayEnd },
        end_at: { gt: dayStart },
      },
      select: { technician_user_id: true, start_at: true, end_at: true },
    });

    const stepMs = SLOT_STEP_MINUTES * 60 * 1000;
    const durMs = query.durationMinutes * 60 * 1000;
    const now = Date.now();
    const slots: { technicianId: string; technicianName: string; startAt: string; endAt: string }[] = [];

    for (const tech of techs) {
      const techBusy = busy.filter(b => b.technician_user_id === tech.user_id);
      for (let t = dayStart.getTime(); t + durMs <= dayEnd.getTime(); t += stepMs) {
        if (t < now) continue;
        const start = new Date(t);
        const end = new Date(t + durMs);
        const overlaps = techBusy.some(b => b.start_at < end && b.end_at > start);
        if (!overlaps) {
          slots.push({
            technicianId: tech.technician_id!,
            technicianName: tech.users.full_name,
            startAt: start.toISOString(),
            endAt: end.toISOString(),
          });
        }
      }
    }
    return { date: query.date, durationMinutes: query.durationMinutes, closed, slots };
  }
}
