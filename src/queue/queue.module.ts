import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Call } from '../calls/call.entity';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { ElevenLabsModule } from '../elevenlabs/elevenlabs.module';
import { CallDispatchProcessor } from './call-dispatch.processor';
import { CALL_DISPATCH_QUEUE } from './constants';

@Module({
  imports: [
    TypeOrmModule.forFeature([Call]),
    BullModule.registerQueue({ name: CALL_DISPATCH_QUEUE }),
    ElevenLabsModule,
    CampaignsModule,
  ],
  providers: [CallDispatchProcessor],
})
export class QueueModule {}
