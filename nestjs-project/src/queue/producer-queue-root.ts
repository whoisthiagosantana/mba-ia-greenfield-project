import { BullModule } from '@nestjs/bullmq';
import type { DynamicModule } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import queueConfig from '../config/queue.config';

/**
 * Queue connection of a process that only publishes jobs: commands are not
 * buffered while Redis is away, so a request fails instead of hanging.
 */
export function producerQueueRoot(): DynamicModule {
  return BullModule.forRootAsync({
    inject: [queueConfig.KEY],
    useFactory: (config: ConfigType<typeof queueConfig>) => ({
      connection: {
        host: config.host,
        port: config.port,
        enableOfflineQueue: false,
      },
      prefix: config.prefix,
    }),
  });
}
