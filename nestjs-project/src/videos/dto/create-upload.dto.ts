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
  /** Name of the file on the client, used as the default title. */
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_FILE_NAME_LENGTH)
  fileName: string;

  /** MIME type of the file; must be a video type. */
  @IsString()
  @Matches(VIDEO_CONTENT_TYPE_PATTERN)
  @MaxLength(MAX_CONTENT_TYPE_LENGTH)
  contentType: string;

  /** Exact size of the file in bytes, up to 10 GiB. */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  sizeBytes: number;

  /** Title of the video; defaults to the file name without extension. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_TITLE_LENGTH)
  title?: string;
}
