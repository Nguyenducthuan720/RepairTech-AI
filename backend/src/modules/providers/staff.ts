import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
const key = (providerId: string, userId: string) => ({ provider_id_user_id: { provider_id: providerId, user_id: userId } });

/** Serialises changes to one account's access, so an admin grant and a shop position cannot be made together. */
export const lockAccess = (tx: Tx, userId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'access:' + userId}, 0))`;

export async function isAdmin(tx: Tx, userId: string) {
  return Boolean(await tx.user_roles.findFirst({ where: { user_id: userId, roles: { code: 'admin' } }, select: { user_id: true } }));
}

export async function setMember(tx: Tx, providerId: string, userId: string, role: 'manager' | 'staff') {
  await lockAccess(tx, userId);
  if (await isAdmin(tx, userId)) throw new ConflictException('Tài khoản này là quản trị viên nên không thể làm người của cửa hàng');
  const current = await tx.provider_members.findUnique({ where: key(providerId, userId) });
  if (current?.member_role === 'owner') throw new ConflictException('Không đổi vai trò của chủ cửa hàng được');
  return tx.provider_members.upsert({
    where: key(providerId, userId),
    update: { member_role: role, active: true },
    create: { provider_id: providerId, user_id: userId, member_role: role, active: true },
  });
}

export async function setTechnician(tx: Tx, providerId: string, userId: string, skills?: string[]) {
  const profile = await tx.service_profiles.findUnique({ where: { provider_id: providerId } });
  if (!profile) throw new BadRequestException('Đơn vị này chưa đăng ký hồ sơ dịch vụ sửa chữa');
  const member = await tx.provider_members.findFirst({ where: { provider_id: providerId, user_id: userId, active: true } });
  if (!member) throw new BadRequestException('Người dùng phải là nhân sự đang hoạt động của đơn vị');
  return tx.technicians.upsert({
    where: key(providerId, userId),
    update: { active: true, ...(skills ? { skills } : {}) },
    create: { provider_id: providerId, user_id: userId, active: true, skills: skills ?? [] },
  });
}

/** Access ends at once. Visits already booked with a technician must be settled first (BR-052). */
export async function dropMember(tx: Tx, providerId: string, userId: string) {
  await lockAccess(tx, userId);
  const [member] = await tx.$queryRaw<{ member_role: string }[]>`
    SELECT member_role FROM provider_members
    WHERE provider_id=${providerId}::uuid AND user_id=${userId}::uuid AND active FOR UPDATE`;
  if (!member) throw new NotFoundException('Không tìm thấy nhân sự đang làm việc');
  if (member.member_role === 'owner') throw new ConflictException('Không gỡ chủ cửa hàng được');
  await stopTechnician(tx, providerId, userId);
  await tx.provider_members.update({ where: key(providerId, userId), data: { active: false } });
  await syncShopRoles(tx, userId);
}

export async function stopTechnician(tx: Tx, providerId: string, userId: string) {
  const visits = await tx.appointments.count({
    where: { provider_id: providerId, technician_user_id: userId, status: { in: ['scheduled', 'in_progress'] } },
  });
  if (visits) throw new ConflictException(`Kỹ thuật viên còn ${visits} lịch hẹn chưa xong. Hãy hoàn tất hoặc hủy các lịch này trước.`);
  await tx.technicians.updateMany({ where: { provider_id: providerId, user_id: userId }, data: { active: false } });
}

/** Seller, repair and technician roles follow the positions held at verified shops (BR-058). */
export async function syncShopRoles(tx: Tx, userId: string) {
  const positions = await tx.provider_members.findMany({
    where: { user_id: userId, active: true, providers: { status: 'verified' } },
    include: {
      providers: { include: { seller_profiles: { select: { provider_id: true } }, service_profiles: { select: { provider_id: true } } } },
      technicians: { select: { active: true } },
    },
  });
  const wanted = new Set<string>();
  for (const p of positions) {
    const technician = [p.technicians].flat().some(t => t?.active);
    if (technician) wanted.add('technician');
    if (p.member_role === 'staff' && technician) continue;
    if (p.providers.seller_profiles) wanted.add('seller');
    if (p.providers.service_profiles) wanted.add('service_provider');
  }
  const roles = await tx.roles.findMany({ where: { code: { in: ['seller', 'service_provider', 'technician'] } } });
  const ids = (keep: boolean) => roles.filter(r => wanted.has(r.code) === keep).map(r => r.id);
  await tx.user_roles.deleteMany({ where: { user_id: userId, role_id: { in: ids(false) } } });
  await tx.user_roles.createMany({ data: ids(true).map(role_id => ({ user_id: userId, role_id })), skipDuplicates: true });
}
