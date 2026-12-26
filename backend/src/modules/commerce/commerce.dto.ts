import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { OrderStatus } from './seller-orders.service';

export class QuantityDto {
  @ApiProperty({ minimum: 1, maximum: 999 })
  @IsInt() @Min(1) @Max(999)
  quantity!: number;

  @ApiProperty({ description: 'Đơn giá khách vừa xem, tính bằng VND' })
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  price!: number;
}

export class AddItemDto extends QuantityDto {
  @ApiProperty() @IsUUID()
  productId!: string;
}

export class CheckoutDto {
  @ApiProperty() @IsString() @Length(2, 100) @Matches(/\S/)
  recipient!: string;

  @ApiProperty() @Matches(/^(?:0|\+84)\d{9,10}$/)
  phone!: string;

  @ApiProperty() @IsString() @Length(8, 300) @Matches(/\S/)
  address!: string;

  @ApiProperty({ description: 'Giá trị version trả về từ GET /cart' })
  @Matches(/^[a-f0-9]{64}$/)
  version!: string;
}

export class ReturnRequestDto {
  @ApiPropertyOptional({ description: 'Lý do trả hàng, gửi tới cửa hàng qua thông báo' })
  @IsOptional() @IsString() @Length(5, 500) @Matches(/\S/)
  reason?: string;
}

export class SellerOrderStatusDto {
  @ApiProperty({
    enum: ['confirmed', 'processing', 'shipping', 'delivered', 'delivery_failed', 'completed', 'cancelled', 'returned'],
  })
  @IsIn(['confirmed', 'processing', 'shipping', 'delivered', 'delivery_failed', 'completed', 'cancelled', 'returned'])
  status!: OrderStatus;

  @ApiPropertyOptional({ description: 'Bắt buộc khi từ chối yêu cầu trả hàng' })
  @IsOptional() @IsString() @Length(5, 500) @Matches(/\S/)
  reason?: string;
}
