import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CollectWindowsController, RepairController } from './repair.controller';
import { RepairService } from './repair.service';
import { IntakeService } from './intake.service';
import { TripsService } from './trips.service';

@Module({
  imports: [AuthModule],
  controllers: [CollectWindowsController, RepairController],
  providers: [RepairService, IntakeService, TripsService],
  exports: [RepairService],
})
export class RepairModule {}
