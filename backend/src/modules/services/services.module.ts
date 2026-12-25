import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CommerceModule } from '../commerce/commerce.module';
import { RepairModule } from '../repair/repair.module';
import { ServicesController } from './services.controller';
import { ServicesCatalogService } from './services.service';

@Module({
  imports: [AuthModule, CommerceModule, RepairModule],
  controllers: [ServicesController],
  providers: [ServicesCatalogService],
  exports: [ServicesCatalogService],
})
export class ServicesModule {}
