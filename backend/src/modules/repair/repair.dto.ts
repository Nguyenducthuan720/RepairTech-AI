import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt,
  IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested,
} from 'class-validator';

export const CUSTOMER_GROUPS = ['bought_elsewhere', 'out_of_warranty', 'on_site_care'] as const;
export const SERIAL = /^\s*[A-Za-z0-9][A-Za-z0-9 -]{3,38}[A-Za-z0-9]\s*$/;
export const SERIAL_MESSAGE = { message: 'Số sê-ri hoặc IMEI gồm 5 đến 40 chữ, số' };

export class IntakeDto {
  @ApiProperty() @IsString() @Length(2, 100) @Matches(/\S/)
  fullName!: string;

  @ApiProperty() @Matches(/^(?:0|\+84)\d{9,10}$/, { message: 'Số điện thoại chưa đúng' })
  phone!: string;

  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  deviceDescription!: string;

  @ApiProperty() @IsString() @Length(3, 2000) @Matches(/\S/)
  symptoms!: string;

  @ApiPropertyOptional({ description: 'Tình trạng máy lúc nhận: vết xước, phụ kiện kèm theo' })
  @IsOptional() @IsString() @Length(2, 1000)
  condition?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(SERIAL, SERIAL_MESSAGE)
  serialNumber?: string;

  @ApiProperty({ enum: CUSTOMER_GROUPS }) @IsIn(CUSTOMER_GROUPS)
  customerGroup!: typeof CUSTOMER_GROUPS[number];

  @ApiPropertyOptional({ description: 'Khách có lịch đang chờ nhưng đưa thêm máy khác' }) @IsOptional() @IsBoolean()
  anotherDevice?: boolean;
}

export class FindIntakeDto {
  @ApiProperty({ description: 'Số điện thoại, mã hẹn hoặc mã phiếu' }) @IsString() @Length(4, 40) @Matches(/\S/)
  query!: string;
}

export class ReceiveDeviceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 1000)
  condition?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(SERIAL, SERIAL_MESSAGE)
  serialNumber?: string;
}

const COUNTER_ACTIONS = ['approve', 'decline', 'approve_change', 'decline_change', 'stop', 'accept', 'rework'] as const;
export class CounterDecisionDto {
  @ApiProperty({ enum: COUNTER_ACTIONS }) @IsIn(COUNTER_ACTIONS)
  action!: typeof COUNTER_ACTIONS[number];

  @ApiPropertyOptional({ description: 'Bắt buộc khi máy còn lỗi' }) @IsOptional() @IsString() @Length(5, 500) @Matches(/\S/)
  reason?: string;
}

export class QuotationItemDto {
  @ApiProperty({ enum: ['part', 'labor', 'fee'] }) @IsIn(['part', 'labor', 'fee'])
  kind!: 'part' | 'labor' | 'fee';

  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  description!: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  productId?: string;

  @ApiProperty() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  unitPrice!: number;

  @ApiProperty({ default: 1 }) @IsInt() @Min(1) @Max(100)
  quantity!: number;
}

export class CreateAppointmentDto {
  @ApiProperty() @IsUUID()
  quotationId!: string;

  @ApiProperty() @IsUUID()
  technicianId!: string;

  @ApiProperty({ description: 'Thời gian bắt đầu (ISO 8601)' }) @IsDateString()
  startAt!: string;

  @ApiProperty({ description: 'Thời gian kết thúc (ISO 8601)' }) @IsDateString()
  endAt!: string;
}

export class OfficialQuotePayloadDto {
  @ApiProperty() @IsString() @Length(2, 1000) @Matches(/\S/)
  terms!: string;

  @ApiProperty() @IsString() @Length(2, 500) @Matches(/\S/)
  warrantyTerms!: string;

  @ApiProperty({ minimum: 15, maximum: 1440 }) @IsInt() @Min(15) @Max(1440)
  durationMinutes!: number;

  @ApiProperty() @IsDateString()
  expiresAt!: string;

  @ApiProperty({ type: [QuotationItemDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => QuotationItemDto)
  items!: QuotationItemDto[];
}

export class InspectRepairOrderDto {
  @ApiProperty() @IsString() @Length(3, 2000) @Matches(/\S/)
  inspectionResult!: string;

  @ApiPropertyOptional({ description: 'Báo giá chính thức sau khi kiểm tra thực tế' })
  @IsOptional() @ValidateNested() @Type(() => OfficialQuotePayloadDto)
  officialQuote?: OfficialQuotePayloadDto;
}

export const COURIER_PAYMENTS = ['cash', 'online'] as const;

export class PickupPlaceDto {
  @ApiProperty({ description: 'Một khu vực trong pickup.areas của cửa hàng' }) @IsString() @Length(1, 80)
  area!: string;

  @ApiProperty({ description: 'Số nhà, đường, phường' }) @IsString() @Length(5, 200) @Matches(/\S/)
  address!: string;
}

export class AssignCourierDto {
  @ApiProperty() @IsUUID()
  userId!: string;
}

export class CollectTimeDto {
  @ApiProperty({ description: 'Lấy từ GET /providers/:id/collect-windows' }) @IsDateString()
  collectFrom!: string;
}

export class CollectDeviceDto {
  @ApiProperty({ description: 'Tình trạng máy và phụ kiện lúc lấy' }) @IsString() @Length(2, 1000) @Matches(/\S/)
  condition!: string;

  @ApiPropertyOptional() @IsOptional() @Matches(SERIAL, SERIAL_MESSAGE)
  serialNumber?: string;
}

export class ReturnModeDto {
  @ApiProperty({ description: 'true = mang máy trả tận nơi, false = khách tới cửa hàng lấy' }) @IsBoolean()
  home!: boolean;
}

export class DeliverDeviceDto {
  @ApiProperty({ enum: COURIER_PAYMENTS }) @IsIn(COURIER_PAYMENTS)
  payment!: typeof COURIER_PAYMENTS[number];
}

export class CollectWindowsQueryDto {
  @ApiProperty({ example: '2027-01-05' }) @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;
}

export const CALL_ANSWERS = ['agreed', 'declined', 'unreached'] as const;

/** What the shop found, what it told the customer on the phone, and what the customer answered (BR-093). */
export class PriceCallDto extends InspectRepairOrderDto {
  @ApiProperty({ enum: CALL_ANSWERS }) @IsIn(CALL_ANSWERS)
  answer!: typeof CALL_ANSWERS[number];

  @ApiPropertyOptional({ description: 'Giờ hẹn khách tới lấy máy; bắt buộc khi máy ở cửa hàng và khách còn sửa' })
  @IsOptional() @IsDateString()
  pickupAt?: string;

  @ApiPropertyOptional({ description: 'Lúc đã nói chuyện với khách; bắt buộc trừ khi chưa gọi được (BR-102)' })
  @IsOptional() @IsDateString()
  calledAt?: string;

  @ApiPropertyOptional({ description: 'Đơn lấy máy tận nơi: mang máy trả tận nơi hay khách tới lấy' })
  @IsOptional() @IsBoolean()
  returnHome?: boolean;
}

export class ApproveOfficialDto {
  @ApiProperty() @IsBoolean()
  approved!: boolean;

  @ApiPropertyOptional({ description: 'ID báo giá chính thức cần duyệt; mặc định lấy báo giá mới nhất' })
  @IsOptional() @IsUUID()
  quotationId?: string;
}

export class ChangeItemDto {
  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  description!: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  productId?: string;

  @ApiProperty() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  unitPrice!: number;

  @ApiProperty({ default: 1 }) @IsInt() @Min(1) @Max(100)
  quantity!: number;
}

export class CreateChangeRequestDto {
  @ApiProperty() @IsString() @Length(3, 1000) @Matches(/\S/)
  reason!: string;

  @ApiProperty({ type: [ChangeItemDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ChangeItemDto)
  items!: ChangeItemDto[];
}

export class DecideChangeRequestDto {
  @ApiProperty() @IsBoolean()
  approved!: boolean;

  @ApiPropertyOptional({ default: false, description: 'Nếu từ chối phát sinh, có dừng sửa chữa để quyết toán không' })
  @IsOptional() @IsBoolean()
  stopRepair?: boolean;
}

export class SubmitTestResultDto {
  @ApiProperty() @IsString() @Length(2, 2000) @Matches(/\S/)
  testResult!: string;
}

export class CompleteRepairDto {
  @ApiProperty({ default: true, description: 'true = nghiệm thu đạt, false = yêu cầu xử lý lại' })
  @IsBoolean()
  accepted!: boolean;

  @ApiPropertyOptional({ description: 'Bắt buộc khi accepted = false: máy còn lỗi gì' })
  @IsOptional() @IsString() @Length(5, 500) @Matches(/\S/)
  reason?: string;
}

export class BundlePurchaseInstallDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty() @IsUUID()
  deviceModelId!: string;

  @ApiProperty({ default: 1 }) @IsInt() @Min(1) @Max(10)
  quantity!: number;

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

  @ApiPropertyOptional({ description: 'Công cơ bản đã hiển thị khi xem trước gói' })
  @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  laborFee?: number;

  @ApiPropertyOptional({ description: 'Phí kiểm tra đã hiển thị khi xem trước gói' })
  @IsOptional() @IsInt() @Min(0)
  inspectionFee?: number;
}
