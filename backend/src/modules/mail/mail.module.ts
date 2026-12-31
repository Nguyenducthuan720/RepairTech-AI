import { Module } from '@nestjs/common';
import { CustomerMailService } from './customer-mail.service';
import { DailyMailService } from './daily-mail.service';
import { Mailer } from './mailer.service';

@Module({ providers: [Mailer, DailyMailService, CustomerMailService], exports: [Mailer] })
export class MailModule {}
