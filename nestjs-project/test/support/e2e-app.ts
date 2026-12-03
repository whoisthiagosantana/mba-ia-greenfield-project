import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { AuthService } from '../../src/auth/auth.service';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';

export interface E2eContext {
  app: INestApplication<App>;
  module: TestingModule;
  dataSource: DataSource;
  throttlerStorage: ThrottlerStorageService;
}

/** Boots AppModule with the same pipes and filters as `main.ts`. */
export async function createE2eApp(): Promise<E2eContext> {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = module.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  return {
    app,
    module,
    dataSource: module.get(DataSource),
    throttlerStorage: module.get<ThrottlerStorageService>(ThrottlerStorage),
  };
}

export interface TestUser {
  email: string;
  accessToken: string;
}

/** Registers a user (which creates their channel), confirms and logs in. */
export async function signUp(app: INestApplication<App>): Promise<TestUser> {
  const email = `e2e_${randomBytes(6).toString('hex')}@example.com`;
  const password = 'password123';
  const mailService = app.get(AuthService)['mailService'];
  let confirmationToken = '';
  const spy = jest
    .spyOn(mailService, 'sendConfirmationEmail')
    .mockImplementationOnce((_email: string, _name: string, token: string) => {
      confirmationToken = token;
      return Promise.resolve();
    });

  await request(app.getHttpServer())
    .post('/auth/register')
    .send({ email, password })
    .expect(201);
  spy.mockRestore();
  await request(app.getHttpServer())
    .get('/auth/confirm-email')
    .query({ token: confirmationToken })
    .expect(204);
  const login = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);

  return {
    email,
    accessToken: (login.body as { access_token: string }).access_token,
  };
}
