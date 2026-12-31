import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';

export type Tx = Prisma.TransactionClient;

export function asMoney(value: bigint | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ConflictException('Giá trị tiền tệ vượt giới hạn');
  }
  return Number(value);
}

export function withActor<T>(db: PrismaService, actorId: string | null, fn: (tx: Tx) => Promise<T>) {
  return db.$transaction(async tx => {
    if (actorId) {
      await tx.$executeRaw`SELECT set_config('app.actor_id', ${actorId}, true)`;
    }
    return fn(tx);
  }, { maxWait: 10000, timeout: 20000 });
}

export async function assertProviderMember(
  tx: Tx,
  providerId: string,
  userId: string,
  allowedRoles?: ('owner' | 'manager' | 'staff')[],
) {
  const member = await tx.provider_members.findFirst({
    where: {
      provider_id: providerId,
      user_id: userId,
      active: true,
      ...(allowedRoles ? { member_role: { in: allowedRoles } } : {}),
    },
    include: { providers: true },
  });
  if (!member) throw new ForbiddenException('Không thuộc đơn vị cung cấp này');
  return member;
}

/** A shop's own people cannot trade with it, or they could rate themselves (BR-050). */
export async function assertNotOwnShop(tx: Tx, providerIds: string[], userId: string) {
  const member = await tx.provider_members.findFirst({
    where: { provider_id: { in: providerIds }, user_id: userId, active: true }, select: { user_id: true },
  });
  if (member) throw new ConflictException('Bạn là người của cửa hàng này nên không thể tự đặt tại đây');
}

export function mapDbError(error: unknown, fallbackMessage = 'Xung đột trạng thái dữ liệu'): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') throw new ConflictException('Dữ liệu đã tồn tại');
    if (error.code === 'P2003') throw new BadRequestException('Mục đã chọn không còn tồn tại. Hãy tải lại trang và chọn lại.');
    if (error.code === 'P2034') throw new ConflictException(fallbackMessage);
    const pgCode = (error.meta as { code?: string } | undefined)?.code;
    const pgMsg = (error.meta as { message?: string } | undefined)?.message ?? error.message ?? '';
    if (pgCode === '23514' || pgCode === '23P01' || pgCode === '23505') {
      throwConflictFromPgMessage(pgCode, pgMsg, fallbackMessage);
    }
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    const msg = error.message ?? '';
    if (msg.includes('23P01') || msg.includes('exclusion constraint')) {
      throw new ConflictException('Khung giờ của kỹ thuật viên đã bị trùng');
    }
    if (msg.includes('23514') || msg.includes('23505')) {
      throwConflictFromPgMessage('23514', msg, fallbackMessage);
    }
  }
  throw error;
}

function throwConflictFromPgMessage(pgCode: string, pgMsg: string, fallbackMessage: string): never {
  if (pgMsg.includes('Expired or empty quote')) throw new ConflictException('Báo giá đã hết hạn hoặc trống');
  if (pgMsg.includes('Invalid quote or technician')) throw new ConflictException('Báo giá hoặc kỹ thuật viên không hợp lệ');
  if (pgMsg.includes('Insufficient stock')) throw new ConflictException('Không đủ tồn kho');
  if (pgMsg.includes('Completed purchase required')) throw new ConflictException('Cần hoàn tất giao dịch trước khi thực hiện');
  if (pgMsg.includes('Warranty not active')) throw new ConflictException('Phiếu bảo hành không còn hiệu lực');
  if (pgMsg.includes('Unapproved change')) throw new ConflictException('Phát sinh chưa được khách hàng duyệt');
  if (pgCode === '23P01') throw new ConflictException('Khung giờ của kỹ thuật viên đã bị trùng');
  throw new ConflictException(fallbackMessage);
}
