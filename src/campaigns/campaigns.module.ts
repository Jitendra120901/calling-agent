import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Call } from '../calls/call.entity';
import { ContactsModule } from '../contacts/contacts.module';
import { CALL_DISPATCH_QUEUE } from '../queue/constants';
import { VoiceAgentModule } from '../voice-agent/voice-agent.module';
import { Campaign } from './campaign.entity';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Campaign, Call]),
    BullModule.registerQueue({ name: CALL_DISPATCH_QUEUE }),
    ContactsModule,
    VoiceAgentModule,
  ],
  controllers: [CampaignsController],
  providers: [CampaignsService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
