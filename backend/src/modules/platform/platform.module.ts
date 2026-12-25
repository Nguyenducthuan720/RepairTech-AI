import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service';
import { ExpiryService } from './expiry.service';
import { InventoryGateway } from './inventory.gateway';
import { PlatformController } from './platform.controller';

@Global()
@Module({
  controllers: [PlatformController],
  providers: [CacheService, InventoryGateway, ExpiryService],
  exports: [CacheService, InventoryGateway, ExpiryService],
})
export class PlatformModule {}
