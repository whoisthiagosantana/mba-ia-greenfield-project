import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import appConfig from '../config/app.config';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { producerQueueRoot } from '../queue/producer-queue-root';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VideosModule } from '../videos/videos.module';

/** VideosModule wired to the real database, object storage and queue. */
export async function createVideosTestModule(): Promise<TestingModule> {
  const module = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        load: [appConfig, queueConfig, storageConfig],
      }),
      TypeOrmModule.forRoot({
        type: 'postgres',
        host: process.env.DB_HOST ?? 'db',
        port: Number(process.env.DB_PORT ?? 5432),
        username: process.env.DB_USERNAME ?? 'streamtube',
        password: process.env.DB_PASSWORD ?? 'streamtube',
        database: process.env.DB_DATABASE ?? 'streamtube',
        entities: [User, Channel, RefreshToken, VerificationToken, Video],
        synchronize: true,
      }),
      producerQueueRoot(),
      VideosModule,
    ],
  }).compile();

  return module.init();
}
