import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, assertProviderMember, mapDbError, withActor } from '../../middleware/transaction.helper';
import { isOpenOn, shopHours } from '../repair/booking-window';
import {
  AddMemberDto, AddTechnicianDto, CreateServicePriceDto, ProviderQueryDto,
  RegisterProviderDto, ServicesCatalogQueryDto, SlotsQueryDto, UpdateProviderDto, UpdateServicePriceDto,
} from './providers.dto';

@Injectable()
export class ProvidersService {
  constructor(private readonly db: PrismaService) {}

  async listPublic(query: ProviderQueryDto) {
    const rows = await this.db.providers.findMany({
      where: {
        status: 'verified',
        ...(query.city ? { city: { contains: query.city.trim(), mode: 'insensitive' } } : {}),
        ...(query.type === 'seller' ? { seller_profiles: { isNot: null } } : {}),
        ...(query.type === 'service' ? { service_profiles: { isNot: null } } : {}),
        ...(query.specialty ? { service_profiles: { specialties: { has: query.specialty.trim() } } } : {}),
      },
      include: {
        seller_profiles: true,
        service_profiles: { include: { technicians: { where: { active: true }, select: { id: true, skills: true } } } },
      },
      orderBy: [{ is_demo: 'asc' }, { name: 'asc' }],
    });
    return rows.map(p => ({
      id: p.id, name: p.name, city: p.city, addressLine: p.address_line,
      status: p.status, isDemo: p.is_demo,
      isSeller: Boolean(p.seller_profiles),
      isServiceProvider: Boolean(p.service_profiles),
      returnPolicy: p.seller_profiles?.return_policy ?? null,
      specialties: p.service_profiles?.specialties ?? [],
      openingHours: p.service_profiles?.opening_hours ?? {},
      activeTechnicianCount: p.service_profiles?.technicians.length ?? 0,
    }));
  }

  async mine(userId: string) {
    const rows = await this.db.provider_members.findMany({
      where: { user_id: userId, active: true },
      include: {
        providers: { include: { seller_profiles: true, service_profiles: true } },
      },
    });
    return rows.map(m => ({
      providerId: m.provider_id,
      memberRole: m.member_role,
      name: m.providers.name,
      city: m.providers.city,
      addressLine: m.providers.address_line,
      status: m.providers.status,
      isSeller: Boolean(m.providers.seller_profiles),
      isServiceProvider: Boolean(m.providers.service_profiles),
    }));
  }

  async detail(id: string) {
    const p = await this.db.providers.findFirst({
      where: { id, status: 'verified' },
      include: {
        seller_profiles: true,
        service_profiles: {
          include: {
            technicians: {
              where: { active: true },
              include: { provider_members: { include: { users: { select: { full_name: true } } } } },
            },
            service_prices: { where: { approved_at: { not: null } }, include: { categories: true }, orderBy: { service_name: 'asc' } },
          },
        },
      },
    });
    if (!p) throw new NotFoundException('Không tìm thấy đơn vị cung cấp');
    return {
      id: p.id, name: p.name, city: p.city, addressLine: p.address_line, isDemo: p.is_demo,
      isSeller: Boolean(p.seller_profiles),
      isServiceProvider: Boolean(p.service_profiles),
      returnPolicy: p.seller_profiles?.return_policy ?? null,
      specialties: p.service_profiles?.specialties ?? [],
      openingHours: p.service_profiles?.opening_hours ?? {},
      technicians: (p.service_profiles?.technicians ?? []).map(t => ({
        id: t.id, userId: t.user_id, fullName: t.provider_members.users.full_name, skills: t.skills,
      })),
      servicePrices: (p.service_profiles?.service_prices ?? []).map(s => ({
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
          status: 'pending',
        },
      });
      await tx.provider_members.create({
        data: { provider_id: provider.id, user_id: userId, member_role: 'owner', active: true },
      });
      if (dto.isSeller) {
        await tx.seller_profiles.create({
          data: { provider_id: provider.id, return_policy: dto.returnPolicy?.trim() ?? null },
        });
      }
      if (dto.isServiceProvider) {
        await tx.service_profiles.create({
          data: {
            provider_id: provider.id,
            specialties: dto.specialties ?? [],
            opening_hours: { start: '08:00', end: '18:00', ...dto.openingHours } as Prisma.InputJsonValue,
          },
        });
      }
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
      await assertProviderMember(tx, providerId, userId, ['owner', 'manager']);
      const updated = await tx.providers.update({
        where: { id: providerId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
          ...(dto.addressLine !== undefined ? { address_line: dto.addressLine.trim() } : {}),
        },
      });
      if (dto.returnPolicy !== undefined) {
        await tx.seller_profiles.updateMany({
          where: { provider_id: providerId },
          data: { return_policy: dto.returnPolicy.trim() },
        });
      }
      if (dto.specialties !== undefined || dto.openingHours !== undefined) {
        await tx.service_profiles.updateMany({
          where: { provider_id: providerId },
          data: {
            ...(dto.specialties !== undefined ? { specialties: dto.specialties } : {}),
            ...(dto.openingHours !== undefined ? { opening_hours: { ...dto.openingHours } as Prisma.InputJsonValue } : {}),
          },
        });
      }
      return { id: updated.id, name: updated.name, city: updated.city, addressLine: updated.address_line, status: updated.status };
    });
  }

  async addMember(actorId: string, providerId: string, dto: AddMemberDto) {
    return withActor(this.db, actorId, async tx => {
      await assertProviderMember(tx, providerId, actorId, ['owner']);
      const target = await tx.users.findFirst({ where: { email: dto.email.toLowerCase(), status: 'active' } });
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản hoạt động với email này');
      const current = await tx.provider_members.findUnique({
        where: { provider_id_user_id: { provider_id: providerId, user_id: target.id } },
      });
      if (current?.member_role === 'owner') throw new ConflictException('Không đổi vai trò của chủ cửa hàng được');
      const member = await tx.provider_members.upsert({
        where: { provider_id_user_id: { provider_id: providerId, user_id: target.id } },
        update: { member_role: dto.memberRole, active: true },
        create: { provider_id: providerId, user_id: target.id, member_role: dto.memberRole, active: true },
      });
      return { providerId: member.provider_id, userId: member.user_id, memberRole: member.member_role, active: member.active };
    });
  }

  async listMembers(actorId: string, providerId: string) {
    await assertProviderMember(this.db, providerId, actorId, ['owner', 'manager']);
    const rows = await this.db.provider_members.findMany({
      where: { provider_id: providerId, active: true },
      include: { users: { select: { full_name: true, email: true } }, technicians: { select: { active: true, skills: true } } },
    });
    const order = ['owner', 'manager', 'staff'];
    return rows.map(m => {
      const tech = [m.technicians].flat().find(t => t?.active);
      return {
        userId: m.user_id, fullName: m.users.full_name, email: m.users.email, memberRole: m.member_role,
        isTechnician: Boolean(tech), skills: tech?.skills ?? [],
      };
    }).sort((a, b) => order.indexOf(a.memberRole) - order.indexOf(b.memberRole) || a.fullName.localeCompare(b.fullName, 'vi'));
  }

  /** Access ends at once. Visits already booked with a technician must be settled first (BR-052). */
  async removeMember(actorId: string, providerId: string, userId: string) {
    return withActor(this.db, actorId, async tx => {
      await assertProviderMember(tx, providerId, actorId, ['owner']);
      const [member] = await tx.$queryRaw<{ member_role: string }[]>`
        SELECT member_role FROM provider_members
        WHERE provider_id=${providerId}::uuid AND user_id=${userId}::uuid AND active FOR UPDATE`;
      if (!member) throw new NotFoundException('Không tìm thấy nhân sự đang làm việc');
      if (member.member_role === 'owner') throw new ConflictException('Không gỡ chủ cửa hàng được');
      const visits = await tx.appointments.count({
        where: { provider_id: providerId, technician_user_id: userId, status: { in: ['scheduled', 'in_progress'] } },
      });
      if (visits) throw new ConflictException(`Kỹ thuật viên còn ${visits} lịch hẹn chưa xong. Hãy hoàn tất hoặc hủy các lịch này trước.`);
      await tx.technicians.updateMany({ where: { provider_id: providerId, user_id: userId }, data: { active: false } });
      await tx.provider_members.update({
        where: { provider_id_user_id: { provider_id: providerId, user_id: userId } }, data: { active: false },
      });
      return { providerId, userId, active: false };
    });
  }

  async addTechnician(actorId: string, providerId: string, dto: AddTechnicianDto) {
    return withActor(this.db, actorId, async tx => {
      const membership = await assertProviderMember(tx, providerId, actorId, ['owner', 'manager']);
      const profile = await tx.service_profiles.findUnique({ where: { provider_id: providerId } });
      if (!profile) throw new BadRequestException('Đơn vị này chưa đăng ký hồ sơ dịch vụ sửa chữa');
      const member = await tx.provider_members.findFirst({
        where: { provider_id: providerId, user_id: dto.userId, active: true },
      });
      if (!member) throw new BadRequestException('Người dùng phải là nhân sự đang hoạt động của đơn vị');
      const tech = await tx.technicians.upsert({
        where: { provider_id_user_id: { provider_id: providerId, user_id: dto.userId } },
        update: { active: true, ...(dto.skills ? { skills: dto.skills } : {}) },
        create: { provider_id: providerId, user_id: dto.userId, active: true, skills: dto.skills ?? [] },
      });
      if (membership.providers.status === 'verified') {
        const techRole = await tx.roles.findUniqueOrThrow({ where: { code: 'technician' } });
        await tx.user_roles.upsert({
          where: { user_id_role_id: { user_id: dto.userId, role_id: techRole.id } },
          update: {},
          create: { user_id: dto.userId, role_id: techRole.id },
        });
      }
      return { id: tech.id, providerId: tech.provider_id, userId: tech.user_id, active: tech.active, skills: tech.skills };
    }).catch(e => mapDbError(e, 'Không thể đăng ký kỹ thuật viên'));
  }

  async createServicePrice(actorId: string, providerId: string, dto: CreateServicePriceDto) {
    if (dto.laborMax < dto.laborMin) throw new BadRequestException('laborMax phải lớn hơn hoặc bằng laborMin');
    return withActor(this.db, actorId, async tx => {
      await assertProviderMember(tx, providerId, actorId, ['owner', 'manager']);
      const profile = await tx.service_profiles.findUnique({ where: { provider_id: providerId } });
      if (!profile) throw new ConflictException('Đơn vị chưa có hồ sơ dịch vụ sửa chữa');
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
      service_profiles: {
        providers: {
          status: 'verified',
          ...(query.city ? { city: { contains: query.city.trim(), mode: 'insensitive' } } : {}),
        },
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
          service_profiles: { include: { providers: { select: { id: true, name: true, city: true, address_line: true, is_demo: true } } } },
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
          id: s.service_profiles.providers.id,
          name: s.service_profiles.providers.name,
          city: s.service_profiles.providers.city,
          addressLine: s.service_profiles.providers.address_line,
          isDemo: s.service_profiles.providers.is_demo,
        },
      })),
    };
  }

  /** Operational summary dashboard for verified seller/service provider owners & managers. */
  async dashboard(userId: string, providerId: string) {
    const member = await assertProviderMember(this.db, providerId, userId, ['owner', 'manager']);
    if (member.providers.status !== 'verified') throw new ForbiddenException('Cửa hàng chưa được xác minh');
    const [orders, repairOrders, lowStock, pendingWarranties, serviceReviews] = await Promise.all([
      this.db.orders.findMany({
        where: { provider_id: providerId },
        include: { order_items: true, checkout_groups: { select: { payments: {
          where: { status: { in: ['paid', 'refund_pending'] } }, select: { id: true }, take: 1,
        } } } },
      }),
      this.db.repair_orders.findMany({
        where: { provider_id: providerId },
        include: { repair_order_items: true },
      }),
      this.db.$queryRaw<{ id: string; sku: string; name: string; available: number }[]>`
        SELECT p.id, p.sku, p.name, i.available
        FROM products p JOIN inventories i ON i.product_id=p.id
        WHERE p.provider_id=${providerId}::uuid AND p.status='published' AND i.available<=2
        ORDER BY i.available, p.name, p.id`,
      this.db.warranty_requests.count({
        where: {
          status: 'pending',
          OR: [
            { warranties: { order_items: { provider_id: providerId } } },
            { warranties: { repair_orders: { provider_id: providerId } } },
          ],
        },
      }),
      this.db.service_reviews.findMany({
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
        completedRepairRevenue += ro.repair_order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
      }
    }
    const avgRating = serviceReviews.length
      ? Number((serviceReviews.reduce((s, r) => s + r.rating, 0) / serviceReviews.length).toFixed(2))
      : null;

    return {
      providerId,
      orders: { total: orders.length, byStatus: ordersByStatus, completedRevenueVnd: asMoney(completedPartsRevenue) ?? 0 },
      repairs: { total: repairOrders.length, byStatus: repairsByStatus, completedRevenueVnd: asMoney(completedRepairRevenue) ?? 0 },
      lowStockAlerts: lowStock,
      pendingWarrantyClaims: pendingWarranties,
      serviceRating: { count: serviceReviews.length, average: avgRating },
    };
  }

  async slots(providerId: string, query: SlotsQueryDto) {
    const provider = await this.db.providers.findFirst({
      where: { id: providerId, status: 'verified' },
      include: {
        service_profiles: {
          include: {
            technicians: {
              where: {
                active: true,
                ...(query.technicianId ? { id: query.technicianId } : {}),
                provider_members: { active: true },
              },
              include: { provider_members: { include: { users: { select: { full_name: true } } } } },
            },
          },
        },
      },
    });
    if (!provider?.service_profiles) throw new NotFoundException('Không tìm thấy đơn vị sửa chữa đã xác minh');
    const techs = provider.service_profiles.technicians;
    const hours = shopHours(provider.service_profiles.opening_hours);
    // The shop's own working day in Asia/Ho_Chi_Minh (+07:00).
    const midnight = new Date(`${query.date}T00:00:00+07:00`);
    if (Number.isNaN(midnight.getTime())) throw new BadRequestException('Ngày không hợp lệ');
    const closed = !isOpenOn(hours, query.date);
    if (closed || !techs.length) return { date: query.date, durationMinutes: query.durationMinutes, closed, slots: [] };
    const dayStart = new Date(midnight.getTime() + hours.open * 60_000);
    const dayEnd = new Date(midnight.getTime() + hours.close * 60_000);

    const busy = await this.db.appointments.findMany({
      where: {
        technician_user_id: { in: techs.map(t => t.user_id) },
        status: { in: ['scheduled', 'in_progress'] },
        start_at: { lt: dayEnd },
        end_at: { gt: dayStart },
      },
      select: { technician_user_id: true, start_at: true, end_at: true },
    });

    const stepMs = 30 * 60 * 1000;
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
            technicianId: tech.id,
            technicianName: tech.provider_members.users.full_name,
            startAt: start.toISOString(),
            endAt: end.toISOString(),
          });
        }
      }
    }
    return { date: query.date, durationMinutes: query.durationMinutes, closed, slots };
  }
}
