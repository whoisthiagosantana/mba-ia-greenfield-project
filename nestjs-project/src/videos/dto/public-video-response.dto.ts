import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';

export class PublicVideoResponseDto {
  @ApiProperty({ example: 'q8Zk3bTn1aE' })
  publicId: string;

  @ApiProperty({ example: 'My trip' })
  title: string;

  @ApiProperty({ example: 'http://localhost:3000/videos/q8Zk3bTn1aE' })
  url: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.READY })
  status: VideoStatus;

  @ApiProperty({ example: 12.5 })
  durationSeconds: number;

  @ApiProperty({ example: 1920 })
  width: number;

  @ApiProperty({ example: 1080 })
  height: number;

  @ApiProperty({ example: 'h264' })
  videoCodec: string;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audioCodec: string | null;

  @ApiProperty({ example: 'mov,mp4,m4a,3gp,3g2,mj2' })
  containerFormat: string;

  @ApiProperty({ type: Number, nullable: true, example: 4500000 })
  bitRate: number | null;

  @ApiProperty({ example: 70000000 })
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}
