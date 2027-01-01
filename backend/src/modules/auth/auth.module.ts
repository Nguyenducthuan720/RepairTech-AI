import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../../middleware/auth.guard';
import { MailModule } from '../mail/mail.module';
import { AuthController } from './auth.controller';
import { BrowserController } from './browser.controller';
import { FixedAdminService } from './fixed-admin.service';
import { GoogleService } from './google.service';
import { AuthService } from './auth.service';

@Module({
  imports: [MailModule, JwtModule.registerAsync({
    inject: [ConfigService],
    useFactory: (config: ConfigService) => {
      const secret = config.getOrThrow<string>('JWT_SECRET');
      if (secret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
      return { secret, signOptions: { expiresIn: 900 } };
    },
  })],
  controllers: [AuthController, BrowserController],
  providers: [AuthService, FixedAdminService, GoogleService, AuthGuard],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
