import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
  type HttpRedirectResponse,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { CreateUploadResponseDto } from './dto/create-upload-response.dto';
import { CreateUploadDto } from './dto/create-upload.dto';
import { PartUrlsResponseDto } from './dto/part-urls-response.dto';
import { PublicVideoResponseDto } from './dto/public-video-response.dto';
import { RequestPartUrlsDto } from './dto/request-part-urls.dto';
import { UploadStatusResponseDto } from './dto/upload-status-response.dto';
import { countParts } from './upload-layout';
import {
  PUBLIC_VIDEO_THROTTLE,
  UPLOAD_PART_SIZE_BYTES,
  type ProcessingError,
} from './videos.constants';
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

  @SkipThrottle()
  @Post(':publicId/upload/parts')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Sign upload URLs for parts',
    description:
      'Returns presigned URLs that accept a PUT of each requested part straight into object storage.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed URLs',
    type: PartUrlsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or part number above the part count',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The upload no longer accepts parts',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async createPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: RequestPartUrlsDto,
  ): Promise<PartUrlsResponseDto> {
    return this.videosService.createPartUrls(
      user.sub,
      publicId,
      dto.partNumbers,
    );
  }

  @SkipThrottle()
  @Get(':publicId/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the upload status',
    description:
      'Returns the processing status of the video and, while in draft, the parts already in storage.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload status',
    type: UploadStatusResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getUploadStatus(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadStatusResponseDto> {
    const { video, partCount, uploadedParts } =
      await this.videosService.getUploadStatus(user.sub, publicId);
    return {
      publicId: video.public_id,
      status: video.status,
      partSize: UPLOAD_PART_SIZE_BYTES,
      partCount,
      uploadedParts,
      processingError: video.processing_error as ProcessingError | null,
    };
  }

  @SkipThrottle()
  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Assembles the uploaded parts, checks the final size and queues the video for processing. Safe to repeat while processing.',
  })
  @ApiResponse({
    status: 202,
    description: 'Video queued for processing',
    type: CompleteUploadResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description:
      'Parts missing, size mismatch, parts refused by storage or status that does not accept completion',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<CompleteUploadResponseDto> {
    const video = await this.videosService.completeUpload(user.sub, publicId);
    return { publicId: video.public_id, status: video.status };
  }

  @Public()
  @Throttle(PUBLIC_VIDEO_THROTTLE)
  @Get(':publicId')
  @ApiOperation({
    summary: 'Get a video',
    description: 'Public metadata of a video that finished processing.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video metadata',
    type: PublicVideoResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getVideo(
    @Param('publicId') publicId: string,
  ): Promise<PublicVideoResponseDto> {
    const video = await this.videosService.getPublicVideo(publicId);
    // The worker fills every one of these before a video becomes ready.
    return {
      publicId: video.public_id,
      title: video.title,
      url: this.videosService.buildVideoUrl(video.public_id),
      status: video.status,
      durationSeconds: video.duration_seconds!,
      width: video.width!,
      height: video.height!,
      videoCodec: video.video_codec!,
      audioCodec: video.audio_codec,
      containerFormat: video.container_format!,
      bitRate: video.bit_rate,
      sizeBytes: video.size_bytes,
      createdAt: video.created_at.toISOString(),
    };
  }

  @Public()
  @Throttle(PUBLIC_VIDEO_THROTTLE)
  @Get(':publicId/stream')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a short-lived storage URL that serves the video with Range support.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to object storage' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async stream(
    @Param('publicId') publicId: string,
  ): Promise<HttpRedirectResponse> {
    const url = await this.videosService.getStreamUrl(publicId);
    return { url, statusCode: HttpStatus.FOUND };
  }

  @Public()
  @Throttle(PUBLIC_VIDEO_THROTTLE)
  @Get(':publicId/download')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a short-lived storage URL that saves the file under its original name.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to object storage' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async download(
    @Param('publicId') publicId: string,
  ): Promise<HttpRedirectResponse> {
    const url = await this.videosService.getDownloadUrl(publicId);
    return { url, statusCode: HttpStatus.FOUND };
  }

  @Public()
  @Throttle(PUBLIC_VIDEO_THROTTLE)
  @Get(':publicId/thumbnail')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get the thumbnail of a video',
    description:
      'Redirects to a short-lived storage URL of the JPEG thumbnail.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to object storage' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async thumbnail(
    @Param('publicId') publicId: string,
  ): Promise<HttpRedirectResponse> {
    const url = await this.videosService.getThumbnailUrl(publicId);
    return { url, statusCode: HttpStatus.FOUND };
  }
}
