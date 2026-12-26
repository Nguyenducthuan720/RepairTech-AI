import {
  Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { CartService } from './cart.service';
import { AddItemDto, CheckoutDto, QuantityDto, ReturnRequestDto } from './commerce.dto';
import { CustomerGuard, CustomerId } from './customer.guard';
import { OrdersService } from './orders.service';
import { SellerOrdersService } from './seller-orders.service';

@ApiTags('Commerce')
@ApiBearerAuth()
@UseGuards(CustomerGuard)
@Controller()
export class CommerceController {
  constructor(
    private readonly cart: CartService,
    private readonly orders: OrdersService,
    private readonly sellerOrders: SellerOrdersService,
  ) {}

  @Get('cart')
  read(@CustomerId() customer: string) { return this.cart.read(customer); }

  @Post('cart/items')
  add(@CustomerId() customer: string, @Body() dto: AddItemDto) { return this.cart.add(customer, dto); }

  @Patch('cart/items/:id')
  change(@CustomerId() customer: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: QuantityDto) {
    return this.cart.change(customer, id, dto);
  }

  @Delete('cart/items/:id')
  remove(@CustomerId() customer: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.cart.change(customer, id);
  }

  @Post('checkouts')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  checkout(@CustomerId() customer: string, @Headers('idempotency-key') key: string, @Body() dto: CheckoutDto) {
    return this.orders.checkout(customer, key, dto);
  }

  @Get('orders')
  list(@CustomerId() customer: string) { return this.orders.list(customer); }

  @Get('orders/:id')
  detail(@CustomerId() customer: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.detail(customer, id);
  }

  @Get('orders/:id/timeline')
  timeline(@CustomerId() customer: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.timeline(customer, id);
  }

  @Post('orders/:id/cancel') @HttpCode(200)
  cancel(@CustomerId() customer: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.cancel(customer, id);
  }

  @Post('orders/:id/confirm-delivery') @HttpCode(200)
  confirmDelivery(@CustomerId() customer: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sellerOrders.customerConfirmDelivery(customer, id);
  }

  @Post('orders/:id/return-request') @HttpCode(200)
  returnRequest(@CustomerId() customer: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnRequestDto) {
    return this.sellerOrders.customerRequestReturn(customer, id, dto?.reason);
  }
}
