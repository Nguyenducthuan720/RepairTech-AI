import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { CreateAddressDto, UpdateAddressDto } from './addresses.dto';

@Injectable()
export class AddressesService {
  constructor(private readonly db: PrismaService) {}

  private serialize(a: { id: string; recipient: string; phone: string; address_line: string; city: string; is_default: boolean }) {
    return {
      id: a.id, recipient: a.recipient, phone: a.phone,
      addressLine: a.address_line, city: a.city, isDefault: a.is_default,
    };
  }

  async list(userId: string) {
    const rows = await this.db.addresses.findMany({
      where: { user_id: userId },
      orderBy: [{ is_default: 'desc' }, { id: 'asc' }],
    });
    return rows.map(a => this.serialize(a));
  }

  async create(userId: string, dto: CreateAddressDto) {
    return this.db.$transaction(async tx => {
      if (dto.isDefault) {
        await tx.addresses.updateMany({ where: { user_id: userId, is_default: true }, data: { is_default: false } });
      }
      const created = await tx.addresses.create({
        data: {
          user_id: userId, recipient: dto.recipient.trim(), phone: dto.phone,
          address_line: dto.addressLine.trim(), city: dto.city.trim(), is_default: Boolean(dto.isDefault),
        },
      });
      return this.serialize(created);
    });
  }

  async update(userId: string, id: string, dto: UpdateAddressDto) {
    return this.db.$transaction(async tx => {
      const existing = await tx.addresses.findFirst({ where: { id, user_id: userId } });
      if (!existing) throw new NotFoundException('Không tìm thấy địa chỉ');
      if (dto.isDefault === true) {
        await tx.addresses.updateMany({
          where: { user_id: userId, is_default: true, id: { not: id } },
          data: { is_default: false },
        });
      }
      const updated = await tx.addresses.update({
        where: { id },
        data: {
          ...(dto.recipient !== undefined ? { recipient: dto.recipient.trim() } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.addressLine !== undefined ? { address_line: dto.addressLine.trim() } : {}),
          ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
          ...(dto.isDefault !== undefined ? { is_default: dto.isDefault } : {}),
        },
      });
      return this.serialize(updated);
    });
  }

  async remove(userId: string, id: string) {
    const result = await this.db.addresses.deleteMany({ where: { id, user_id: userId } });
    if (result.count === 0) throw new NotFoundException('Không tìm thấy địa chỉ');
    return { deleted: true };
  }
}
