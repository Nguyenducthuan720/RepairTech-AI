import { Global, Module } from '@nestjs/common';
import { AuthGuard } from '../../middleware/auth.guard';
import { AuthModule } from '../auth/auth.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

export { NotificationsService } from './notifications.service';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, AuthGuard],
  exports: [NotificationsService, AuthGuard],
})
export class NotificationsModule {}
