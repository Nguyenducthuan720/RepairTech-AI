import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject,
  IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min,
} from 'class-validator';
import { AUDIT_KINDS } from './audit-view';

export class UpdateUserStatusDto {
  @ApiProperty({ enum: ['active', 'locked', 'archived'] })
  @IsIn(['active', 'locked', 'archived'])
  status!: 'active' | 'locked' | 'archived';
}

export class SetAdminDto {
  @ApiProperty() @IsBoolean()
  enabled!: boolean;
}

export class AssignShopDto {
  @ApiProperty() @IsUUID()
  providerId!: string;

  @ApiProperty({ enum: ['manager', 'technician'] }) @IsIn(['manager', 'technician'])
  position!: 'manager' | 'technician';
}

export class UserQueryDto {
  @ApiPropertyOptional({ enum: ['pending', 'active', 'locked', 'archived'] })
  @IsOptional() @IsIn(['pending', 'active', 'locked', 'archived'])
  status?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120)
  q?: string;
}

export class CreateBrandDto {
  @ApiProperty() @IsString() @Length(1, 80) @Matches(/\S/)
  name!: string;
}

export class CreateDeviceModelDto {
  @ApiProperty() @IsUUID()
  deviceTypeId!: string;

  @ApiProperty() @IsUUID()
  brandId!: string;

  @ApiProperty() @IsString() @Length(1, 120) @Matches(/\S/)
  model!: string;

  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  sourceRef!: string;

  @ApiPropertyOptional() @IsOptional() @IsObject()
  specifications?: Record<string, unknown>;
}

export class UpsertCompatibilityDto {
  @ApiProperty() @IsUUID()
  productId!: string;

  @ApiProperty() @IsUUID()
  deviceModelId!: string;

  @ApiProperty({ enum: ['unknown', 'verified', 'incompatible'] })
  @IsIn(['unknown', 'verified', 'incompatible'])
  status!: 'unknown' | 'verified' | 'incompatible';

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 300) @Matches(/\S/)
  sourceRef?: string;

  @ApiPropertyOptional() @IsOptional() @IsObject()
  requirements?: Record<string, unknown>;
}

export class CreateFaultCategoryDto {
  @ApiProperty() @IsString() @Length(2, 120) @Matches(/\S/)
  name!: string;
}

export class CreateFaultDto {
  @ApiProperty() @IsUUID()
  faultCategoryId!: string;

  @ApiProperty() @IsString() @Length(2, 64) @Matches(/^[A-Z0-9_]+$/)
  code!: string;

  @ApiProperty() @IsString() @Length(2, 150) @Matches(/\S/)
  name!: string;
}

export class CreateFaultPartMappingDto {
  @ApiProperty() @IsUUID()
  faultId!: string;

  @ApiProperty() @IsUUID()
  categoryId!: string;

  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  sourceRef!: string;
}

export class CreateKnowledgeDocumentDto {
  @ApiProperty() @IsString() @Length(2, 80) @Matches(/^[A-Za-z0-9._-]+$/)
  code!: string;

  @ApiProperty() @IsString() @Length(2, 250) @Matches(/\S/)
  title!: string;

  @ApiProperty({ default: '1' }) @IsString() @Length(1, 32)
  version!: string;

  @ApiProperty() @IsString() @Length(5, 500) @Matches(/\S/)
  sourceUrl!: string;

  @ApiPropertyOptional() @IsOptional() @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean()
  isDemo?: boolean;

  @ApiProperty({ type: [String] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsString({ each: true })
  chunks!: string[];
}

export class AuditQueryDto {
  @ApiPropertyOptional({ enum: AUDIT_KINDS }) @IsOptional() @IsIn(AUDIT_KINDS)
  kind?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  actorId?: string;

  @ApiPropertyOptional({ default: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit = 50;
}

export class TrendsQueryDto {
  @ApiPropertyOptional({ enum: [7, 30, 90], default: 30 })
  @IsOptional() @Type(() => Number) @IsIn([7, 30, 90])
  days = 30;
}
