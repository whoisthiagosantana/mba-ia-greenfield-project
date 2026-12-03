import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';

export class CreateUploadResponseDto {
  @ApiProperty({ example: 'q8Zk3bTn1aE' })
  publicId: string;

  @ApiProperty({ example: 'http://localhost:3000/videos/q8Zk3bTn1aE' })
  url: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 'My trip' })
  title: string;

  @ApiProperty({ example: 67108864, description: 'Size of each part in bytes' })
  partSize: number;

  @ApiProperty({ example: 2, description: 'Number of parts to upload' })
  partCount: number;
}
