import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import { SellerOrderStatusDto } from './commerce.dto';
import { SellerOrdersService } from './seller-orders.service';

@ApiTags('Seller Orders')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Roles('seller')
@Controller('seller/orders')
export class SellerOrdersController {
  constructor(private readonly sellerOrders: SellerOrdersService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.sellerOrders.list(user.id, status);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sellerOrders.detail(user.id, id);
  }

  @Post(':id/status') @HttpCode(200)
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SellerOrderStatusDto,
  ) {
    return this.sellerOrders.updateStatus(user.id, id, dto.status, dto.reason);
  }
}
