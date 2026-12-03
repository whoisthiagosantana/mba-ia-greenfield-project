import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  MAX_CONTENT_TYPE_LENGTH,
  MAX_FILE_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_VIDEO_SIZE_BYTES,
  VIDEO_CONTENT_TYPE_PATTERN,
} from '../videos.constants';

export class CreateUploadDto {
  @ApiProperty({
    description: 'Name of the file on the client, used as the default title',
    example: 'my-trip.mp4',
    maxLength: MAX_FILE_NAME_LENGTH,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_FILE_NAME_LENGTH)
  fileName: string;

  @ApiProperty({
    description: 'MIME type of the file; must be a video type',
    example: 'video/mp4',
    maxLength: MAX_CONTENT_TYPE_LENGTH,
  })
  @IsString()
  @Matches(VIDEO_CONTENT_TYPE_PATTERN)
  @MaxLength(MAX_CONTENT_TYPE_LENGTH)
  contentType: string;

  @ApiProperty({
    description: 'Exact size of the file in bytes, up to 10 GiB',
    type: 'integer',
    example: 104857600,
    minimum: 1,
    maximum: MAX_VIDEO_SIZE_BYTES,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  sizeBytes: number;

  @ApiPropertyOptional({
    description:
      'Title of the video; defaults to the file name without extension',
    example: 'My trip',
    maxLength: MAX_TITLE_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_TITLE_LENGTH)
  title?: string;
}
