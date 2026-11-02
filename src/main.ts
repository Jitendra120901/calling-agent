import { join } from 'path';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  // rawBody: true is required so the ElevenLabs webhook controller can
  // verify the HMAC signature against the exact bytes that were sent —
  // a re-serialized JSON body will not match the signature.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  // Default 100kb Express body limit is too small for ElevenLabs post-call
  // webhooks — long conversations' transcripts routinely exceed it.
  app.useBodyParser('json', { limit: '10mb' });

  app.useStaticAssets(join(__dirname, '..', 'public'));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
}

bootstrap();
