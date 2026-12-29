import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

type Tx = Prisma.TransactionClient;
const SHOP_ROLES = ['seller', 'service_provider', 'technician'];
const key = (providerId: string, userId: string) => ({ provider_id_user_id: { provider_id: providerId, user_id: userId } });

/** Serialises changes to one account's access, so an admin grant and a shop position cannot be made together. */
export const lockAccess = (tx: Tx, userId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'access:' + userId}, 0))`;

export async function isAdmin(tx: Tx, userId: string) {
  return Boolean(await tx.users.findFirst({ where: { id: userId, roles: { has: 'admin' } }, select: { id: true } }));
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
  const shop = await tx.providers.findFirst({ where: { id: providerId, is_service: true }, select: { id: true } });
  if (!shop) throw new BadRequestException('Đơn vị này chưa đăng ký hồ sơ dịch vụ sửa chữa');
  const member = await tx.provider_members.findFirst({ where: { provider_id: providerId, user_id: userId, active: true } });
  if (!member) throw new BadRequestException('Người dùng phải là nhân sự đang hoạt động của đơn vị');
  return tx.provider_members.update({
    where: key(providerId, userId),
    data: { technician_id: member.technician_id ?? randomUUID(), technician_active: true, ...(skills ? { skills } : {}) },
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
  const visits = await tx.repair_orders.count({
    where: { provider_id: providerId, technician_user_id: userId, visit_status: { in: ['scheduled', 'in_progress'] } },
  });
  if (visits) throw new ConflictException(`Kỹ thuật viên còn ${visits} lịch hẹn chưa xong. Hãy hoàn tất hoặc hủy các lịch này trước.`);
  await tx.provider_members.updateMany({ where: { provider_id: providerId, user_id: userId }, data: { technician_active: false } });
}

/** Seller, repair and technician roles follow the positions held at verified shops (BR-058). */
export async function syncShopRoles(tx: Tx, userId: string) {
  const positions = await tx.provider_members.findMany({
    where: { user_id: userId, active: true, providers: { status: 'verified' } },
    include: { providers: { select: { is_seller: true, is_service: true } } },
  });
  const wanted = new Set<string>();
  for (const p of positions) {
    if (p.technician_active) wanted.add('technician');
    if (p.member_role === 'staff' && p.technician_active) continue;
    if (p.providers.is_seller) wanted.add('seller');
    if (p.providers.is_service) wanted.add('service_provider');
  }
  const { roles } = await tx.users.findUniqueOrThrow({ where: { id: userId }, select: { roles: true } });
  const next = [...roles.filter(r => !SHOP_ROLES.includes(r)), ...wanted].sort();
  if (next.join() !== [...roles].sort().join()) await tx.users.update({ where: { id: userId }, data: { roles: next } });
}
