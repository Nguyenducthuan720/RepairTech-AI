import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { VnpaySandboxService } from './vnpay.service';

@Module({
  imports: [AuthModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, VnpaySandboxService],
  exports: [PaymentsService, VnpaySandboxService],
})
export class PaymentsModule {}
