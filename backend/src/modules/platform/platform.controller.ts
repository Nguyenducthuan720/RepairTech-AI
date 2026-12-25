import { Controller, Get, Header } from '@nestjs/common';
import { collectDefaultMetrics, Registry } from 'prom-client';
import { PrismaService } from '../../prisma/prisma.module';

@Controller()
export class PlatformController {
  private readonly registry = new Registry();

  constructor(private readonly db: PrismaService) {
    collectDefaultMetrics({ register: this.registry, prefix: 'repairtech_' });
  }

  @Get('health')
  async health() {
    await this.db.$queryRaw`SELECT id FROM public.catalog LIMIT 1`;
    return { status: 'ok' };
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  metrics() { return this.registry.metrics(); }
}
