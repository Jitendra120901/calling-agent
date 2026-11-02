import { Module } from '@nestjs/common';
import { CallsModule } from '../calls/calls.module';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { ElevenLabsModule } from '../elevenlabs/elevenlabs.module';
import { LeadsModule } from '../leads/leads.module';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [CallsModule, ElevenLabsModule, LeadsModule, CampaignsModule],
  controllers: [WebhooksController],
})
export class WebhooksModule {}
