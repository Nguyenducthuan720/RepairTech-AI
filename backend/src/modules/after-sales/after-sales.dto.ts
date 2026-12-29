import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { SERIAL } from '../repair/repair.dto';

export class CreateWarrantyRequestDto {
  @ApiProperty() @IsUUID()
  warrantyId!: string;

  @ApiProperty() @IsString() @Length(5, 1000) @Matches(/\S/)
  description!: string;
}

export const OUTCOMES = ['repaired', 'replaced', 'refunded', 'no_fault'] as const;
export type ClaimStatus = 'accepted' | 'ready' | 'rejected' | 'resolved';

export class IssuedWarrantiesQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ['active', 'expiring', 'expired'] }) @IsOptional() @IsIn(['active', 'expiring', 'expired'])
  state?: 'active' | 'expiring' | 'expired';

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000)
  page = 1;
}

export class LookupDto {
  @ApiPropertyOptional({ example: 'BH-1A2B3C4D', description: 'Bỏ trống để tìm các phiếu bảo hành theo số điện thoại' })
  @IsOptional() @IsString() @Matches(/^\s*#?(?:(?:BH|DH|SC)-)?[0-9a-f]{8}\s*$/i, { message: 'Mã gồm 8 ký tự, ví dụ BH-1A2B3C4D' })
  code?: string;

  @ApiPropertyOptional({ description: 'Bắt buộc nếu không tra bằng số sê-ri' })
  @ValidateIf(o => o.phone !== undefined || o.serial === undefined)
  @IsString() @Matches(/^\s*(0|\+84)[\d .-]{9,14}\s*$/, { message: 'Số điện thoại chưa đúng' })
  phone?: string;

  @ApiPropertyOptional({ description: 'Số sê-ri hoặc IMEI ghi trên máy, linh kiện' })
  @IsOptional() @Matches(SERIAL, { message: 'Số sê-ri hoặc IMEI gồm 5 đến 40 chữ, số' })
  serial?: string;
}

export class WarrantySerialDto {
  @ApiProperty() @Matches(SERIAL, { message: 'Số sê-ri hoặc IMEI gồm 5 đến 40 chữ, số' })
  serialNumber!: string;
}

export class ResolveWarrantyDto {
  @ApiProperty({ enum: ['accepted', 'ready', 'rejected', 'resolved'] })
  @IsIn(['accepted', 'ready', 'rejected', 'resolved'])
  status!: ClaimStatus;

  @ApiPropertyOptional({ description: 'Ngày hẹn trả, dạng YYYY-MM-DD' }) @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
  dueOn?: string;

  @ApiPropertyOptional({ enum: OUTCOMES }) @IsOptional() @IsIn(OUTCOMES)
  outcome?: typeof OUTCOMES[number];

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000)
  resolution?: string;
}

export class CreateReviewDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID()
  orderItemId?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  repairOrderId?: string;

  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5)
  rating!: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000)
  comment?: string;
}

export class UpdateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5)
  rating!: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000)
  comment?: string;
}

export class CreateDisputeDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID()
  orderId?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  repairOrderId?: string;

  @ApiProperty() @IsString() @Length(5, 2000) @Matches(/\S/)
  description!: string;
}

export class ResolveDisputeDto {
  @ApiProperty({ enum: ['investigating', 'resolved', 'closed'] })
  @IsIn(['investigating', 'resolved', 'closed'])
  status!: 'investigating' | 'resolved' | 'closed';

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000)
  resolution?: string;
}
