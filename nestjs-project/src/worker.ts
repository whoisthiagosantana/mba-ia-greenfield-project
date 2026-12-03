import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

/** Video worker: no HTTP server, only the queue consumer. */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Lets the job in progress finish when the container is stopped.
  app.enableShutdownHooks();
}
void bootstrap();
