import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly redis?: Redis;
  private readonly logger = new Logger(CacheService.name);

  constructor(config: ConfigService) {
    const url = config.get<string>('REDIS_URL');
    if (url) {
      this.redis = new Redis(url, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
      this.redis.on('error', () => this.logger.warn('Redis cache unavailable'));
    }
  }

  async remember<T>(key: string, seconds: number, read: () => Promise<T>): Promise<T> {
    if (this.redis?.status !== 'ready') return read();
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) return JSON.parse(cached) as T;
    const result = await read();
    await this.redis.set(key, JSON.stringify(result), 'EX', seconds).catch(() => null);
    return result;
  }

  onModuleDestroy() { this.redis?.disconnect(); }
}
