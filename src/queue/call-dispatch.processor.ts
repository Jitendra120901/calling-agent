import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Job } from 'bullmq';
import { Repository } from 'typeorm';
import { Call, CallStatus } from '../calls/call.entity';
import { CampaignStatus } from '../campaigns/campaign.entity';
import { CampaignsService } from '../campaigns/campaigns.service';
import { ElevenLabsService } from '../elevenlabs/elevenlabs.service';
import { CALL_DISPATCH_QUEUE } from './constants';

@Processor(CALL_DISPATCH_QUEUE, {
  concurrency: Number(process.env.CALL_DISPATCH_CONCURRENCY ?? 2),
})
export class CallDispatchProcessor extends WorkerHost {
  private readonly logger = new Logger(CallDispatchProcessor.name);

  constructor(
    @InjectRepository(Call)
    private readonly calls: Repository<Call>,
    private readonly elevenLabs: ElevenLabsService,
    private readonly config: ConfigService,
    private readonly campaigns: CampaignsService,
  ) {
    super();
  }

  async process(job: Job<{ callId: string }>): Promise<void> {
    const call = await this.calls.findOne({
      where: { id: job.data.callId },
      relations: { contact: true, campaign: true },
    });

    if (!call) {
      this.logger.warn(`Call ${job.data.callId} no longer exists, skipping`);
      return;
    }

    if (call.campaign.status === CampaignStatus.PAUSED) {
      // Leave it queued; re-starting the campaign re-enqueues queued calls.
      return;
    }

    if (call.contact.doNotCall) {
      call.status = CallStatus.SKIPPED;
      call.errorMessage = 'Contact is flagged do-not-call';
      await this.calls.save(call);
      await this.campaigns.maybeCompleteCampaign(call.campaignId);
      return;
    }

    call.status = CallStatus.DISPATCHING;
    call.attempts += 1;
    await this.calls.save(call);

    const agentPhoneNumberId =
      call.campaign.agentPhoneNumberId ?? this.config.get<string>('ELEVENLABS_AGENT_PHONE_NUMBER_ID');

    if (!agentPhoneNumberId) {
      call.status = CallStatus.FAILED;
      call.errorMessage = 'No agentPhoneNumberId on campaign and no ELEVENLABS_AGENT_PHONE_NUMBER_ID default';
      await this.calls.save(call);
      await this.campaigns.maybeCompleteCampaign(call.campaignId);
      return;
    }

    const dynamicVariables = call.campaign.firstMessageTemplate
      ? { name: call.contact.name ?? 'there' }
      : undefined;

    try {
      const result = await this.elevenLabs.initiateOutboundCall({
        toNumber: call.contact.phoneNumber,
        agentId: call.campaign.agentId,
        agentPhoneNumberId,
        dynamicVariables,
      });

      if (!result.success) {
        call.status = CallStatus.FAILED;
        call.errorMessage = result.message ?? 'Unknown error from ElevenLabs';
        await this.calls.save(call);
        await this.campaigns.maybeCompleteCampaign(call.campaignId);
        return;
      }

      call.status = CallStatus.INITIATED;
      call.conversationId = result.conversationId ?? null;
      call.providerCallId = result.callSid ?? null;
      call.startedAt = new Date();
      await this.calls.save(call);
    } catch (error) {
      // initiateOutboundCall can throw on network/connection errors (as opposed
      // to returning { success: false }). Without this, BullMQ retries the job
      // but the call row stays stuck on DISPATCHING forever, even once BullMQ
      // gives up — mark it FAILED once no retries are left.
      const maxAttempts = job.opts.attempts ?? 1;
      const isLastAttempt = job.attemptsMade + 1 >= maxAttempts;
      call.errorMessage = error instanceof Error ? error.message : 'Unknown error dispatching call';
      if (isLastAttempt) {
        call.status = CallStatus.FAILED;
      }
      await this.calls.save(call);
      if (isLastAttempt) {
        await this.campaigns.maybeCompleteCampaign(call.campaignId);
      }
      throw error;
    }
  }
}
