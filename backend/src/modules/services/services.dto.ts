import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString,
  IsUUID, Length, Matches, Max, Min, ValidateNested,
} from 'class-validator';
import { CUSTOMER_GROUPS, PickupPlaceDto, SERIAL, SERIAL_MESSAGE } from '../repair/repair.dto';

export const SERVICE_TYPES = [
  'MAINTENANCE',
  'UPGRADE',
  'SOFTWARE_DATA',
  'PRE_PURCHASE_INSPECTION',
  'PC_BUILD',
  'REPAIR',
] as const;

export type ServiceTypeCode = (typeof SERVICE_TYPES)[number];

export class ServicesCatalogQueryDto {
  @ApiPropertyOptional({ description: 'Tra công lắp của cửa hàng đang bán sản phẩm này' })
  @IsOptional() @IsUUID()
  productId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100)
  q?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80)
  city?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 40)
  categoryCode?: string;

  @ApiPropertyOptional({ enum: SERVICE_TYPES })
  @IsOptional() @IsIn(SERVICE_TYPES)
  serviceType?: ServiceTypeCode;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000)
  page = 1;

  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize = 20;
}

/** One shop and one hour: the customer comes, or the shop fetches the device (BR-094, BR-103). */
export class BookServiceDto {
  @ApiProperty({ enum: SERVICE_TYPES }) @IsIn(SERVICE_TYPES)
  serviceType!: ServiceTypeCode;

  @ApiPropertyOptional({ description: 'ID gói dịch vụ cụ thể từ GET /services (nếu chọn sẵn cửa hàng)' })
  @IsOptional() @IsUUID()
  servicePriceId?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  deviceModelId?: string;

  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  deviceDescription!: string;

  @ApiProperty({ description: 'Giờ mang máy tới, lấy từ GET /providers/:id/slots?durationMinutes=30' }) @IsDateString()
  visitAt!: string;

  @ApiPropertyOptional({ enum: CUSTOMER_GROUPS }) @IsOptional() @IsIn(CUSTOMER_GROUPS)
  customerGroup?: typeof CUSTOMER_GROUPS[number];

  @ApiPropertyOptional() @IsOptional() @Matches(SERIAL, SERIAL_MESSAGE)
  serialNumber?: string;

  @ApiPropertyOptional({ description: 'Ghi chú bổ sung của khách hàng (tình trạng máy, yêu cầu sao lưu...)' })
  @IsOptional() @IsString() @Length(3, 1500)
  notes?: string;

  @ApiPropertyOptional({ description: 'Lưu vào hồ sơ nếu hồ sơ chưa có số điện thoại' })
  @IsOptional() @Matches(/^(?:0|\+84)\d{9,10}$/, { message: 'Số điện thoại chưa đúng' })
  contactPhone?: string;

  @ApiPropertyOptional({ description: 'Cửa hàng nhận máy. Bỏ trống khi đã chọn servicePriceId' }) @IsOptional() @IsUUID()
  providerId?: string;

  @ApiPropertyOptional({ type: () => PickupPlaceDto, description: 'Cửa hàng tới lấy máy; visitAt là đầu khung giờ lấy' })
  @IsOptional() @ValidateNested() @Type(() => PickupPlaceDto)
  pickup?: PickupPlaceDto;
}

export class InstallOfferQueryDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty() @IsUUID()
  deviceModelId!: string;
}

export class PcBuildItemDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty({ default: 1, minimum: 1, maximum: 10 }) @IsInt() @Min(1) @Max(10)
  quantity = 1;
}

export const PC_BUILD_PURPOSES = ['office', 'coding', 'gaming', 'workstation'] as const;
export type PcBuildPurpose = (typeof PC_BUILD_PURPOSES)[number];

export class PcBuildSuggestDto {
  @ApiProperty({ enum: PC_BUILD_PURPOSES, example: 'gaming' })
  @IsIn(PC_BUILD_PURPOSES)
  purpose!: PcBuildPurpose;

  @ApiPropertyOptional({ description: 'Nhu cầu sử dụng cụ thể, ví dụ chơi game 1440p hoặc lập trình Docker' })
  @IsOptional() @IsString() @Length(0, 350)
  task?: string;

  @ApiPropertyOptional({ default: false, description: 'Chỉ ghép Ryzen 9000 với DDR5 và RTX 50 khi cần GPU rời' })
  @IsOptional() @IsBoolean()
  modernOnly?: boolean;

  @ApiProperty({ example: 6000000, description: 'Ngân sách tối đa cho linh kiện, chưa gồm công lắp, đơn vị VND' })
  @IsInt() @Min(500000) @Max(Number.MAX_SAFE_INTEGER)
  budgetVnd!: number;

  @ApiPropertyOptional({ enum: ['DDR4', 'DDR5', 'any'], default: 'any' })
  @IsOptional() @IsIn(['DDR4', 'DDR5', 'any'])
  memoryType?: 'DDR4' | 'DDR5' | 'any';

  @ApiPropertyOptional({ enum: ['ATX', 'SFX', 'any'], default: 'any' })
  @IsOptional() @IsIn(['ATX', 'SFX', 'any'])
  psuFormFactor?: 'ATX' | 'SFX' | 'any';

  @ApiPropertyOptional({ default: false, description: 'Có cần thêm ổ cứng HDD lưu trữ dung lượng lớn không' })
  @IsOptional() @IsBoolean()
  needStorageHdd?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Có gợi ý thêm màn hình và bàn phím không' })
  @IsOptional() @IsBoolean()
  includePeripherals?: boolean;

  @ApiPropertyOptional({ default: true, description: 'Ưu tiên chọn linh kiện từ cùng một nhà bán để gọn đơn hàng' })
  @IsOptional() @IsBoolean()
  preferSingleSeller?: boolean;

  @ApiPropertyOptional({ description: 'Thành phố muốn tìm dịch vụ lắp ráp PC' })
  @IsOptional() @IsString() @Length(2, 80)
  city?: string;
}

export const PC_PART_CODES = ['CPU', 'MAINBOARD', 'GPU', 'RAM', 'SSD', 'PSU', 'CASE', 'FAN', 'HDD', 'SCREEN', 'KEYBOARD'] as const;

export class PcBuildSwapDto {
  @ApiProperty({ type: [String], description: 'Mã các linh kiện đang có trong bộ máy' })
  @IsArray() @ArrayMinSize(7) @ArrayMaxSize(11) @IsUUID(undefined, { each: true })
  productIds!: string[];

  @ApiProperty({ enum: PC_PART_CODES, description: 'Món muốn đổi' })
  @IsIn(PC_PART_CODES)
  categoryCode!: (typeof PC_PART_CODES)[number];

  @ApiPropertyOptional({ description: 'Từ khóa trong tên, hãng hoặc mã' })
  @IsOptional() @IsString() @Length(0, 80)
  q?: string;
}

export class PcBuildCartLineDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty({ default: 1, minimum: 1, maximum: 10 }) @IsInt() @Min(1) @Max(10)
  quantity = 1;

  @ApiProperty({ description: 'Đơn giá VND khách vừa xem từ kết quả gợi ý' })
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  price!: number;
}

export class PcBuildAddToCartDto {
  @ApiProperty({ type: [PcBuildCartLineDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(15) @ValidateNested({ each: true }) @Type(() => PcBuildCartLineDto)
  items!: PcBuildCartLineDto[];
}

export class PcBuildPlanDto {
  @ApiProperty({ type: [PcBuildItemDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(15) @ValidateNested({ each: true }) @Type(() => PcBuildItemDto)
  items!: PcBuildItemDto[];

  @ApiPropertyOptional({ description: 'Cửa hàng muốn thực hiện lắp ráp PC (nếu có)' })
  @IsOptional() @IsUUID()
  assemblyProviderId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80)
  city?: string;
}

export class InspectionCheckItemDto {
  @ApiProperty({ example: 'battery' }) @IsString() @Length(2, 50) @Matches(/\S/)
  subsystem!: string;

  @ApiProperty({ enum: ['PASS', 'WARN', 'FAIL', 'NOT_TESTED'] })
  @IsIn(['PASS', 'WARN', 'FAIL', 'NOT_TESTED'])
  status!: 'PASS' | 'WARN' | 'FAIL' | 'NOT_TESTED';

  @ApiProperty() @IsString() @Length(1, 300) @Matches(/\S/)
  finding!: string;
}

export class StructuredInspectionReportDto {
  @ApiProperty({ enum: ['PRE_PURCHASE_INSPECTION', 'MAINTENANCE', 'REPAIR', 'SOFTWARE_DATA', 'PC_BUILD'] })
  @IsIn(['PRE_PURCHASE_INSPECTION', 'MAINTENANCE', 'REPAIR', 'SOFTWARE_DATA', 'PC_BUILD'])
  reportType!: 'PRE_PURCHASE_INSPECTION' | 'MAINTENANCE' | 'REPAIR' | 'SOFTWARE_DATA' | 'PC_BUILD';

  @ApiProperty({ enum: ['RECOMMENDED', 'CAUTION', 'NOT_RECOMMENDED', 'COMPLETED'] })
  @IsIn(['RECOMMENDED', 'CAUTION', 'NOT_RECOMMENDED', 'COMPLETED'])
  overallVerdict!: 'RECOMMENDED' | 'CAUTION' | 'NOT_RECOMMENDED' | 'COMPLETED';

  @ApiProperty() @IsString() @Length(3, 1000) @Matches(/\S/)
  summary!: string;

  @ApiProperty({ type: [InspectionCheckItemDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => InspectionCheckItemDto)
  checks!: InspectionCheckItemDto[];
}
