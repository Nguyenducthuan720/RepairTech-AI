import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';

export class CreateWarrantyRequestDto {
  @ApiProperty() @IsUUID()
  warrantyId!: string;

  @ApiProperty() @IsString() @Length(5, 1000) @Matches(/\S/)
  description!: string;
}

export class ResolveWarrantyDto {
  @ApiProperty({ enum: ['accepted', 'rejected', 'resolved'] })
  @IsIn(['accepted', 'rejected', 'resolved'])
  status!: 'accepted' | 'rejected' | 'resolved';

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
