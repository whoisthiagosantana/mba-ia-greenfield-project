import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import databaseConfig from './config/database.config';
import { envValidationSchema } from './config/env.validation';
import queueConfig from './config/queue.config';
import storageConfig from './config/storage.config';
import { typeOrmRoot } from './database/typeorm-root';
import { consumerQueueRoot } from './queue/consumer-queue-root';
import { UsersModule } from './users/users.module';
import { VideoProcessingModule } from './videos/processing/video-processing.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, queueConfig, storageConfig],
      validationSchema: envValidationSchema,
      validationOptions: { allowUnknown: true, abortEarly: false },
    }),
    typeOrmRoot(),
    consumerQueueRoot(),
    // Brings in the entities a video relates to (channel and user).
    UsersModule,
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
