import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CommerceModule } from '../commerce/commerce.module';
import { PaymentsModule } from '../payments/payments.module';
import { ProvidersModule } from '../providers/providers.module';
import { RepairModule } from '../repair/repair.module';
import { ServicesModule } from '../services/services.module';
import { AiController } from './ai.controller';
import { AiInsightsService } from './ai-insights.service';
import { AiService } from './ai.service';
import { AiWorkflowService } from './ai-workflow.service';

@Module({
  imports: [AuthModule, CatalogModule, CommerceModule, RepairModule, ProvidersModule, PaymentsModule, ServicesModule],
  controllers: [AiController],
  providers: [AiService, AiWorkflowService, AiInsightsService],
})
export class AiModule {}
