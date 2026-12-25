import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CartService } from './cart.service';
import { CommerceController } from './commerce.controller';
import { CustomerGuard } from './customer.guard';
import { OrdersService } from './orders.service';
import { SellerOrdersController } from './seller-orders.controller';
import { SellerOrdersService } from './seller-orders.service';

@Module({
  imports: [AuthModule],
  controllers: [CommerceController, SellerOrdersController],
  providers: [CartService, OrdersService, SellerOrdersService, CustomerGuard],
  exports: [CartService, OrdersService, SellerOrdersService],
})
export class CommerceModule {}
