import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.module';
import { CreateAddressDto, UpdateAddressDto } from './addresses.dto';

interface Address { id: string; recipient: string; phone: string; address_line: string; city: string; is_default: boolean }

/** The default address comes first. */
export async function savedAddresses(db: PrismaService, userId: string) {
  const user = await db.users.findUniqueOrThrow({ where: { id: userId }, select: { addresses: true } });
  return (user.addresses as unknown as Address[])
    .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.id.localeCompare(b.id));
}

/** Delivery addresses are a short list kept on the account itself. */
@Injectable()
export class AddressesService {
  constructor(private readonly db: PrismaService) {}

  private serialize(a: Address) {
    return {
      id: a.id, recipient: a.recipient, phone: a.phone,
      addressLine: a.address_line, city: a.city, isDefault: a.is_default,
    };
  }

  async list(userId: string) {
    return (await savedAddresses(this.db, userId)).map(a => this.serialize(a));
  }

  /** Locks the account so two edits cannot overwrite each other. */
  private change<T>(userId: string, fn: (list: Address[]) => { list: Address[]; result: T }) {
    return this.db.$transaction(async tx => {
      const [user] = await tx.$queryRaw<{ addresses: Address[] }[]>`
        SELECT addresses FROM users WHERE id=${userId}::uuid FOR UPDATE`;
      if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
      const { list, result } = fn(user.addresses);
      await tx.users.update({ where: { id: userId }, data: { addresses: list as unknown as Prisma.InputJsonValue } });
      return result;
    });
  }

  create(userId: string, dto: CreateAddressDto) {
    return this.change(userId, list => {
      const created: Address = {
        id: randomUUID(), recipient: dto.recipient.trim(), phone: dto.phone,
        address_line: dto.addressLine.trim(), city: dto.city.trim(), is_default: Boolean(dto.isDefault),
      };
      const rest = created.is_default ? list.map(a => ({ ...a, is_default: false })) : list;
      return { list: [...rest, created], result: this.serialize(created) };
    });
  }

  update(userId: string, id: string, dto: UpdateAddressDto) {
    return this.change(userId, list => {
      const existing = list.find(a => a.id === id);
      if (!existing) throw new NotFoundException('Không tìm thấy địa chỉ');
      const updated: Address = {
        ...existing,
        ...(dto.recipient !== undefined ? { recipient: dto.recipient.trim() } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.addressLine !== undefined ? { address_line: dto.addressLine.trim() } : {}),
        ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
        ...(dto.isDefault !== undefined ? { is_default: dto.isDefault } : {}),
      };
      return {
        list: list.map(a => a.id === id ? updated : dto.isDefault ? { ...a, is_default: false } : a),
        result: this.serialize(updated),
      };
    });
  }

  remove(userId: string, id: string) {
    return this.change(userId, list => {
      if (!list.some(a => a.id === id)) throw new NotFoundException('Không tìm thấy địa chỉ');
      return { list: list.filter(a => a.id !== id), result: { deleted: true } };
    });
  }
}
