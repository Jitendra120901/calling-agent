import { Module } from '@nestjs/common';
import { CallsModule } from '../calls/calls.module';
import { ElevenLabsModule } from '../elevenlabs/elevenlabs.module';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [CallsModule, ElevenLabsModule],
  controllers: [WebhooksController],
})
export class WebhooksModule {}
