import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StorageModule } from '../../storage/storage.module';
import { Video } from '../entities/video.entity';
import { MediaService } from './media.service';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.queue';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

/** Consumer side of the video queue; imported by the worker, never by the API. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
    StorageModule,
  ],
  providers: [MediaService, VideoProcessingService, VideoProcessor],
})
export class VideoProcessingModule {}
