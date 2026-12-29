import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { envConfigModule } from './config/env.config';
import { RequestContextMiddleware } from './middleware/request-context.middleware';
import { PrismaModule } from './prisma/prisma.module';
import { PlatformModule } from './modules/platform/platform.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AuthModule } from './modules/auth/auth.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CommerceModule } from './modules/commerce/commerce.module';
import { RepairModule } from './modules/repair/repair.module';
import { ServicesModule } from './modules/services/services.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { AfterSalesModule } from './modules/after-sales/after-sales.module';
import { AdminModule } from './modules/admin/admin.module';
import { AiModule } from './modules/ai/ai.module';
import { MailModule } from './modules/mail/mail.module';
import { InventoryJobs } from './modules/platform/inventory.jobs';

const redis = process.env.REDIS_URL;

@Module({
  imports: [
    envConfigModule,
    PrismaModule,
    PlatformModule,
    NotificationsModule,
    AuthModule,
    AddressesModule,
    ProvidersModule,
    CatalogModule,
    CommerceModule,
    RepairModule,
    ServicesModule,
    PaymentsModule,
    AfterSalesModule,
    AdminModule,
    AiModule,
    MailModule,
    ...(redis ? [InventoryJobs.register(redis)] : []),
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
