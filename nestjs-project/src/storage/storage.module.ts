import { S3Client } from '@aws-sdk/client-s3';
import { Module, type Provider } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { S3_INTERNAL_CLIENT, S3_PUBLIC_CLIENT } from './storage.constants';
import { StorageService } from './storage.service';

function createClient(
  config: ConfigType<typeof storageConfig>,
  endpoint: string,
): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
    forcePathStyle: true,
    // Otherwise the SDK signs a checksum into part URLs that clients cannot match.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

const clientProviders: Provider[] = [
  {
    provide: S3_INTERNAL_CLIENT,
    inject: [storageConfig.KEY],
    useFactory: (config: ConfigType<typeof storageConfig>) =>
      createClient(config, config.endpoint),
  },
  {
    provide: S3_PUBLIC_CLIENT,
    inject: [storageConfig.KEY],
    useFactory: (config: ConfigType<typeof storageConfig>) =>
      createClient(config, config.publicEndpoint),
  },
];

@Module({
  imports: [ConfigModule.forFeature(storageConfig)],
  providers: [...clientProviders, StorageService],
  exports: [StorageService],
})
export class StorageModule {}
