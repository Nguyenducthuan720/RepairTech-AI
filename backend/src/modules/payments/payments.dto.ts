import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';

export class InitiatePaymentDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID()
  checkoutGroupId?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  repairOrderId?: string;

  @ApiProperty({ enum: ['cod', 'cash', 'vnpay_sandbox'] })
  @IsIn(['cod', 'cash', 'vnpay_sandbox'])
  method!: 'cod' | 'cash' | 'vnpay_sandbox';
}

export class ConfirmCashDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100)
  reference?: string;
}

export class CreateRefundDto {
  @ApiProperty() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER)
  amount!: number;

  @ApiProperty() @IsString() @Length(3, 300) @Matches(/\S/)
  reason!: string;

  @ApiProperty() @IsString() @Length(3, 100) @Matches(/^[A-Za-z0-9._-]+$/)
  reference!: string;
}

export class ResolveRefundDto {
  @ApiProperty({ enum: ['succeeded', 'failed'] })
  @IsIn(['succeeded', 'failed'])
  status!: 'succeeded' | 'failed';
}
