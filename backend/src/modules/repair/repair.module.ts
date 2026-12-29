import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RepairController } from './repair.controller';
import { RepairService } from './repair.service';
import { IntakeService } from './intake.service';

@Module({
  imports: [AuthModule],
  controllers: [RepairController],
  providers: [RepairService, IntakeService],
  exports: [RepairService],
})
export class RepairModule {}
