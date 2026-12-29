import { Module } from '@nestjs/common';
import { DailyMailService } from './daily-mail.service';

@Module({ providers: [DailyMailService] })
export class MailModule {}
