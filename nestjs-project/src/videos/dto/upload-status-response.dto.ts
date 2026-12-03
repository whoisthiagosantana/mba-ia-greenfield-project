import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';
import { PROCESSING_ERRORS, type ProcessingError } from '../videos.constants';

export class UploadedPartDto {
  @ApiProperty({ example: 1 })
  partNumber: number;

  @ApiProperty({ example: 67108864 })
  sizeBytes: number;
}

export class UploadStatusResponseDto {
  @ApiProperty({ example: 'q8Zk3bTn1aE' })
  publicId: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 67108864 })
  partSize: number;

  @ApiProperty({ example: 2 })
  partCount: number;

  @ApiProperty({
    type: [UploadedPartDto],
    description: 'Parts already in storage; filled only while in draft',
  })
  uploadedParts: UploadedPartDto[];

  @ApiProperty({
    enum: Object.values(PROCESSING_ERRORS),
    nullable: true,
    example: null,
  })
  processingError: ProcessingError | null;
}
