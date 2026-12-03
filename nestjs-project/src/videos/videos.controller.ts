import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreateUploadResponseDto } from './dto/create-upload-response.dto';
import { CreateUploadDto } from './dto/create-upload.dto';
import { countParts } from './upload-layout';
import { UPLOAD_PART_SIZE_BYTES } from './videos.constants';
import { VideosService } from './videos.service';

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @SkipThrottle()
  @Post('uploads')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Pre-registers the video as a draft in the channel of the user and opens a multipart upload. The file is sent straight to object storage, never through the API.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created',
    type: CreateUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'The authenticated user has no channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async createUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateUploadDto,
  ): Promise<CreateUploadResponseDto> {
    const video = await this.videosService.createUpload(user.sub, dto);
    return {
      publicId: video.public_id,
      url: this.videosService.buildVideoUrl(video.public_id),
      status: video.status,
      title: video.title,
      partSize: UPLOAD_PART_SIZE_BYTES,
      partCount: countParts(video.size_bytes),
    };
  }
}
