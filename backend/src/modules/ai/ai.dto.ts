import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString,
  IsUUID, Length, Matches, Max, MaxLength, Min, NotContains, ValidateNested,
} from 'class-validator';
import { PickupPlaceDto } from '../repair/repair.dto';

export class PreviewDto {
  @ApiProperty() @IsString() @Length(1, 100) @NotContains('@')
  deviceModel!: string;

  @ApiProperty() @IsString() @Length(3, 1000) @NotContains('@')
  symptoms!: string;
}

export class HelpDto {
  @ApiProperty({ example: 'Quy trình đặt hàng thế nào?' }) @IsString() @Length(2, 4000) @Matches(/\S/)
  content!: string;
}

export class CreateConversationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID()
  deviceModelId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 200)
  deviceDescription?: string;
}

export class SendMessageDto {
  @ApiPropertyOptional({ description: 'Khu vực lọc bảng công sửa chữa' })
  @IsOptional() @IsString() @Length(1, 80) @Matches(/\S/)
  city?: string;

  @ApiProperty() @IsString() @Length(2, 4000) @Matches(/\S/)
  content!: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  deviceModelId?: string;
}

export class ToCartDto {
  @ApiProperty() @IsUUID()
  recommendationId!: string;
}

export class BookAnalysisDto {
  @ApiProperty() @IsUUID()
  providerId!: string;

  @ApiProperty({ description: 'Giờ mang máy tới, lấy từ GET /providers/:id/slots?durationMinutes=30' }) @IsDateString()
  visitAt!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 200) @Matches(/\S/)
  deviceDescription?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(3, 1500)
  notes?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(/^(?:0|\+84)\d{9,10}$/, { message: 'Số điện thoại chưa đúng' })
  contactPhone?: string;

  @ApiPropertyOptional({ type: () => PickupPlaceDto, description: 'Cửa hàng tới lấy máy; visitAt là đầu khung giờ lấy' })
  @IsOptional() @ValidateNested() @Type(() => PickupPlaceDto)
  pickup?: PickupPlaceDto;
}

export class AiPreviewOrderDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty({ default: 1, minimum: 1, maximum: 50 }) @IsInt() @Min(1) @Max(50)
  quantity = 1;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  addressId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100) @Matches(/\S/)
  recipient?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(/^(?:0|\+84)\d{9,10}$/)
  phone?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(8, 300) @Matches(/\S/)
  address?: string;

  @ApiProperty({ enum: ['cod', 'vnpay_sandbox'], default: 'cod' })
  @IsIn(['cod', 'vnpay_sandbox'])
  paymentMethod: 'cod' | 'vnpay_sandbox' = 'cod';

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  conversationId?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  analysisId?: string;
}

export class AiConfirmOrderDto extends AiPreviewOrderDto {
  @ApiProperty({ description: 'Mã confirmationHash trả về từ /ai/workflows/preview-order' })
  @Matches(/^[a-f0-9]{64}$/)
  confirmationHash!: string;
}

export class AiPreviewBundleDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty() @IsUUID()
  deviceModelId!: string;

  @ApiProperty({ default: 1, minimum: 1, maximum: 10 }) @IsInt() @Min(1) @Max(10)
  quantity = 1;

  @ApiPropertyOptional({ example: '2026-12-23' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @ApiPropertyOptional({ default: 60 }) @IsOptional() @IsInt() @Min(15) @Max(480)
  durationMinutes?: number;
}

export class AiConfirmBundleDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty() @IsUUID()
  deviceModelId!: string;

  @ApiProperty({ default: 1 }) @IsInt() @Min(1) @Max(10)
  quantity = 1;

  @ApiProperty() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  seenPrice!: number;

  @ApiProperty() @IsUUID()
  technicianId!: string;

  @ApiProperty() @IsDateString()
  startAt!: string;

  @ApiProperty() @IsDateString()
  endAt!: string;

  @ApiProperty() @IsString() @Length(2, 100) @Matches(/\S/)
  recipient!: string;

  @ApiProperty() @Matches(/^(?:0|\+84)\d{9,10}$/)
  phone!: string;

  @ApiProperty() @IsString() @Length(8, 300) @Matches(/\S/)
  address!: string;

  @ApiProperty() @IsString() @Length(2, 80) @Matches(/\S/)
  city!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(3, 500)
  symptoms?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  laborFee?: number;

  @ApiPropertyOptional({ description: 'Phí kiểm tra đã hiển thị khi xem trước gói' })
  @IsOptional() @IsInt() @Min(0)
  inspectionFee?: number;

  @ApiPropertyOptional({ enum: ['cod', 'vnpay_sandbox'], default: 'cod' })
  @IsOptional() @IsIn(['cod', 'vnpay_sandbox'])
  paymentMethod?: 'cod' | 'vnpay_sandbox';

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  conversationId?: string;
}

export class AiFeedbackDto {
  @ApiProperty() @IsBoolean()
  helpful!: boolean;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000)
  comment?: string;
}

export class UpgradeAdvisorDto {
  @ApiProperty() @IsUUID()
  deviceModelId!: string;

  @ApiProperty({ enum: ['office', 'coding', 'gaming', 'design', 'battery_life'] })
  @IsIn(['office', 'coding', 'gaming', 'design', 'battery_life'])
  goal!: 'office' | 'coding' | 'gaming' | 'design' | 'battery_life';

  @ApiPropertyOptional({ description: 'Ngân sách tối đa (VND)' })
  @IsOptional() @IsInt() @Min(100000) @Max(Number.MAX_SAFE_INTEGER)
  budgetVnd?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80)
  city?: string;
}
