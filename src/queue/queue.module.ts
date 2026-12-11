import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiSettingsModule } from '../ai-settings/ai-settings.module';
import { Call } from '../calls/call.entity';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { VoiceAgentModule } from '../voice-agent/voice-agent.module';
import { CallDispatchProcessor } from './call-dispatch.processor';
import { CALL_DISPATCH_QUEUE } from './constants';

@Module({
  imports: [
    TypeOrmModule.forFeature([Call]),
    BullModule.registerQueue({ name: CALL_DISPATCH_QUEUE }),
    VoiceAgentModule,
    AiSettingsModule,
    CampaignsModule,
  ],
  providers: [CallDispatchProcessor],
})
export class QueueModule {}
