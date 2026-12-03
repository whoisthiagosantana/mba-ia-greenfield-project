import { BullModule } from '@nestjs/bullmq';
import type { DynamicModule } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import queueConfig from '../config/queue.config';

/**
 * Queue connection of a process that consumes jobs: it keeps waiting for Redis
 * to come back instead of failing.
 */
export function consumerQueueRoot(): DynamicModule {
  return BullModule.forRootAsync({
    inject: [queueConfig.KEY],
    useFactory: (config: ConfigType<typeof queueConfig>) => ({
      connection: { host: config.host, port: config.port },
      prefix: config.prefix,
    }),
  });
}
