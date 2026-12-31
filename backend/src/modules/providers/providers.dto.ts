import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested, IsLatitude, IsLongitude,
} from 'class-validator';

export class PositionDto {
  @ApiProperty() @IsLatitude()
  latitude!: number;

  @ApiProperty() @IsLongitude()
  longitude!: number;
}

export class ProviderQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80)
  city?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80)
  specialty?: string;

  @ApiPropertyOptional({ enum: ['seller', 'service'] }) @IsOptional() @IsIn(['seller', 'service'])
  type?: 'seller' | 'service';
}

export class OpeningHoursDto {
  @ApiProperty({ example: '08:00' }) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  start!: string;

  @ApiProperty({ example: '18:00' }) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  end!: string;

  @ApiPropertyOptional({ example: 'T2-T7', description: 'T2 đến T7, CN; dùng khoảng hoặc danh sách cách nhau bằng dấu phẩy' })
  @IsOptional() @Matches(/^(T[2-7]|CN)(-(T[3-7]|CN))?(,(T[2-7]|CN)(-(T[3-7]|CN))?)*$/)
  days?: string;
}

export class RegisterProviderDto {
  @ApiProperty() @IsString() @Length(2, 120) @Matches(/\S/)
  name!: string;

  @ApiProperty() @IsString() @Length(2, 80) @Matches(/\S/)
  city!: string;

  @ApiProperty() @IsString() @Length(5, 300) @Matches(/\S/)
  addressLine!: string;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean()
  isSeller?: boolean;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean()
  isServiceProvider?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 1000)
  returnPolicy?: string;

  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true })
  specialties?: string[];

  @ApiPropertyOptional({ type: () => OpeningHoursDto })
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto)
  openingHours?: OpeningHoursDto;
}

export class UpdateProviderDto {
  @ApiPropertyOptional({ type: [String], description: 'Khu vực cửa hàng tới lấy máy; để trống là không nhận' })
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @Length(2, 80, { each: true }) @Matches(/\S/, { each: true })
  pickupAreas?: string[];

  @ApiPropertyOptional({ description: 'Phí mỗi lượt lấy hoặc trả (VND)' })
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000)
  pickupFee?: number;

  @ApiPropertyOptional({ description: 'Tiền sửa từ mức này thì miễn phí đi lại; 0 là không miễn phí' })
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000)
  pickupFreeFrom?: number;

  @ApiPropertyOptional({ description: 'Số gọi đặt lịch; để trống là bỏ' })
  @IsOptional() @Matches(/^$|^\s*(0|1[89]00|\+84)[\d .-]{4,14}\s*$/, { message: 'Hotline chưa đúng' })
  hotline?: string;

  @ApiPropertyOptional({ type: () => PositionDto, description: 'Vị trí cửa hàng' })
  @IsOptional() @ValidateNested() @Type(() => PositionDto)
  position?: PositionDto;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 120) @Matches(/\S/)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80) @Matches(/\S/)
  city?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(5, 300) @Matches(/\S/)
  addressLine?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 1000)
  returnPolicy?: string;

  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true })
  specialties?: string[];

  @ApiPropertyOptional({ type: () => OpeningHoursDto })
  @IsOptional() @ValidateNested() @Type(() => OpeningHoursDto)
  openingHours?: OpeningHoursDto;
}

export class AddMemberDto {
  @ApiProperty() @IsEmail()
  email!: string;

  @ApiProperty({ enum: ['manager', 'staff'] }) @IsIn(['manager', 'staff'])
  memberRole!: 'manager' | 'staff';
}

export class AddTechnicianDto {
  @ApiProperty() @IsUUID()
  userId!: string;

  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true })
  skills?: string[];
}

export class CreateServicePriceDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID()
  categoryId?: string;

  @ApiProperty() @IsString() @Length(2, 150) @Matches(/\S/)
  serviceName!: string;

  @ApiProperty() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  laborMin!: number;

  @ApiProperty() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  laborMax!: number;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  inspectionFee?: number;

  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  sourceRef!: string;
}

export class UpdateServicePriceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 150) @Matches(/\S/)
  serviceName?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  laborMin?: number;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  laborMax?: number;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  inspectionFee?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 200) @Matches(/\S/)
  sourceRef?: string;
}

export class ServicesCatalogQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100)
  q?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80)
  city?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 40)
  categoryCode?: string;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000)
  page = 1;

  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize = 20;
}

export class SlotsQueryDto {
  @ApiProperty({ example: '2026-12-22', description: 'Ngày đặt lịch (YYYY-MM-DD, giờ Việt Nam UTC+7)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @ApiPropertyOptional({ default: 60, minimum: 15, maximum: 480 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(15) @Max(480)
  durationMinutes = 60;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  technicianId?: string;
}
