import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsJSON, IsOptional, IsString, IsUrl,
  IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CatalogQuery {
  @ApiPropertyOptional({ example: 'BAT' })
  @IsOptional() @IsString() @MaxLength(150)
  q?: string;

  @ApiPropertyOptional({ example: 'RAM' })
  @IsOptional() @IsString() @MaxLength(40)
  categoryCode?: string;

  @ApiPropertyOptional({ example: 'Kingston' })
  @IsOptional() @IsString() @MaxLength(80)
  brand?: string;

  @ApiPropertyOptional({ description: 'Các thông số phải cùng khớp, dạng JSON', example: '{"Memory Type":"DDR5","Capacity":"32 GB"}' })
  @IsOptional() @IsString() @MaxLength(1000) @Matches(/^(?!.*\\u0000)\{.*\}$/) @IsJSON()
  specs?: string;

  @ApiPropertyOptional()
  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  minPrice?: number;

  @ApiPropertyOptional()
  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value))
  @IsBoolean()
  inStock?: boolean;

  @ApiPropertyOptional({ enum: ['name', 'price_asc', 'price_desc', 'newest', 'relevance'] })
  @IsOptional() @IsIn(['name', 'price_asc', 'price_desc', 'newest', 'relevance'])
  sort?: 'relevance' | 'newest' | 'name' | 'price_asc' | 'price_desc';

  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number) @IsInt() @Min(1) @Max(1000000)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize = 20;
}

export class SpecItemDto {
  @ApiProperty() @IsString() @Length(1, 80) @Matches(/\S/)
  name!: string;

  @ApiProperty() @IsString() @Length(1, 200) @Matches(/\S/)
  value!: string;
}

export class CreateProductDto {
  @ApiProperty() @IsUUID()
  providerId!: string;

  @ApiProperty() @IsUUID()
  categoryId!: string;

  @ApiProperty() @IsString() @Length(1, 80) @Matches(/\S/)
  brand!: string;

  @ApiProperty() @IsString() @Length(2, 64) @Matches(/^[A-Za-z0-9._-]+$/)
  sku!: string;

  @ApiProperty() @IsString() @Length(2, 200) @Matches(/\S/)
  name!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500)
  imageUrl?: string;

  @ApiPropertyOptional({ nullable: true, description: 'Giá VND hoặc null nếu cần báo giá' })
  @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  price?: number | null;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(120)
  warrantyMonths?: number;

  @ApiPropertyOptional({ enum: ['draft', 'pending'], default: 'draft' })
  @IsOptional() @IsIn(['draft', 'pending'])
  status?: 'draft' | 'pending';

  @ApiPropertyOptional({ type: [SpecItemDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => SpecItemDto)
  specifications?: SpecItemDto[];
}

export class UpdateProductDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 200) @Matches(/\S/)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500)
  imageUrl?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  price?: number | null;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(120)
  warrantyMonths?: number;

  @ApiPropertyOptional({ enum: ['draft', 'pending', 'archived'] })
  @IsOptional() @IsIn(['draft', 'pending', 'archived'])
  status?: 'draft' | 'pending' | 'archived';

  @ApiPropertyOptional({ type: [SpecItemDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => SpecItemDto)
  specifications?: SpecItemDto[];
}

export class AdjustInventoryDto {
  @ApiProperty({ description: 'Số lượng tồn kho thực tế mới (on_hand)' })
  @IsInt() @Min(0) @Max(1000000)
  onHand!: number;

  @ApiPropertyOptional({ default: 'seller_adjustment' })
  @IsOptional() @IsString() @Length(2, 100) @Matches(/\S/)
  reason?: string;
}
