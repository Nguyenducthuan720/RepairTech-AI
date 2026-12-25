import { Injectable, Module, OnApplicationBootstrap } from '@nestjs/common';
import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ExpiryService } from './expiry.service';

const queueName = 'inventory';

@Injectable()
class InventorySchedule implements OnApplicationBootstrap {
  constructor(@InjectQueue(queueName) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    await this.queue.upsertJobScheduler('reservation-expiry', { every: 60000 }, {
      name: 'expire-reservations', opts: { removeOnComplete: 100, removeOnFail: 100 },
    });
  }
}

@Processor(queueName)
class InventoryWorker extends WorkerHost {
  constructor(private readonly expiry: ExpiryService) { super(); }

  async process() {
    return this.expiry.run();
  }
}

@Module({})
export class InventoryJobs {
  static register(redisUrl: string) {
    const url = new URL(redisUrl);
    return {
      module: InventoryJobs,
      imports: [
        BullModule.forRoot({ connection: {
          host: url.hostname, port: Number(url.port || 6379),
          username: decodeURIComponent(url.username) || undefined,
          password: decodeURIComponent(url.password) || undefined,
          db: Number(url.pathname.slice(1) || 0),
          ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
        }}),
        BullModule.registerQueue({ name: queueName }),
      ],
      providers: [InventorySchedule, InventoryWorker],
    };
  }
}
