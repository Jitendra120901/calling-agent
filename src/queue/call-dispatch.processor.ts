import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Job } from 'bullmq';
import { Repository } from 'typeorm';
import { AiSettingsService } from '../ai-settings/ai-settings.service';
import { Call, CallStatus } from '../calls/call.entity';
import { CampaignStatus } from '../campaigns/campaign.entity';
import { CampaignsService } from '../campaigns/campaigns.service';
import { OutboundCallService } from '../voice-agent/outbound-call.service';
import { PostCallService, type CallOutcome } from '../voice-agent/post-call.service';
import type { TranscriptTurn } from '../voice-agent/voice-agent.service';
import { CALL_DISPATCH_QUEUE } from './constants';

// A failed SIP dial lands here as an error message, not a structured code —
// match the common carrier-level "nobody picked up" phrasings so these show
// up as NO_ANSWER instead of a generic FAILED.
const NO_ANSWER_PATTERN = /busy|no answer|not answered|486|480|cancel/i;

@Processor(CALL_DISPATCH_QUEUE, {
  concurrency: Number(process.env.CALL_DISPATCH_CONCURRENCY ?? 2),
})
export class CallDispatchProcessor extends WorkerHost {
  private readonly logger = new Logger(CallDispatchProcessor.name);

  constructor(
    @InjectRepository(Call)
    private readonly calls: Repository<Call>,
    private readonly outboundCall: OutboundCallService,
    private readonly postCall: PostCallService,
    private readonly aiSettings: AiSettingsService,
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

    if (call.campaign.status === CampaignStatus.COMPLETED && call.status === CallStatus.QUEUED) {
      // A retry job that survived the campaign being ended.
      call.status = CallStatus.SKIPPED;
      call.errorMessage = 'Campaign ended before this call was dialed';
      await this.calls.save(call);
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
    call.startedAt = new Date();
    await this.calls.save(call);

    const roomName = `call-${call.id}`;

    try {
      // The lead is posted the moment the caller agrees to a demo (while the call is
      // still going), and at most once; the end-of-call check below is a safety net.
      // The AI (and API keys) the campaign owner chose on the AI Settings page.
      const ai = await this.aiSettings.runtimeFor(call.campaign.userId);

      let leadSent = false;
      const sendLead = async (transcript: TranscriptTurn[], outcome?: CallOutcome | null) => {
        if (leadSent) return;
        leadSent = true;
        try {
          await this.postCall.sendDemoLead(
            { id: call.id, phoneNumber: call.contact.phoneNumber, contactName: call.contact.name },
            transcript,
            outcome,
            ai.keys.sarvam,
          );
        } catch (error) {
          leadSent = false;
          this.logger.error(`Could not post the demo lead for call ${call.id}: ${error instanceof Error ? error.message : error}`);
        }
      };

      const result = await this.outboundCall.placeCall(call.contact.phoneNumber, roomName, call.contact.name, {
        onDemoRequested: (transcript) => void sendLead(transcript),
      }, ai);

      call.providerCallId = roomName;
      call.transcript = result.transcript;
      call.durationSeconds = result.durationSeconds;
      call.completedAt = new Date();

      if (!result.answered) {
        call.status = NO_ANSWER_PATTERN.test(result.errorMessage ?? '') ? CallStatus.NO_ANSWER : CallStatus.FAILED;
        call.errorMessage = result.errorMessage;
        await this.calls.save(call);
        await this.campaigns.maybeCompleteCampaign(call.campaignId);
        return;
      }

      // Answered, but the AI behind the call could not be reached (e.g. an ElevenLabs agent with no credits).
      if (result.errorMessage) {
        call.status = CallStatus.FAILED;
        call.errorMessage = result.errorMessage;
        await this.calls.save(call);
        await this.campaigns.maybeCompleteCampaign(call.campaignId);
        return;
      }

      call.status = CallStatus.COMPLETED;
      call.callSuccessful = true;

      // Work out what the call achieved. A failure here must never lose the call itself.
      try {
        const outcome = await this.postCall.analyze(result.transcript, ai.keys.sarvam);
        if (outcome) {
          call.summary = outcome.summary || null;
          const value = (v: string | boolean) => ({ value: v });
          call.analysis = {
            data_collection_results: {
              wants_demo: value(outcome.wantsDemo),
              customer_name: value(outcome.customerName),
              lab_name: value(outcome.labName),
              area: value(outcome.area),
              current_software: value(outcome.currentSoftware),
              customer_email: value(outcome.customerEmail),
              callback_phone: value(outcome.callbackPhone),
              call_topic: value(outcome.callTopic),
              callback_time: value(outcome.callbackTime),
            },
          };
          if ((outcome.wantsDemo || outcome.callbackTime) && !leadSent) await sendLead(result.transcript, outcome);
          call.analysis = { ...call.analysis, lead_posted: leadSent };
        }
      } catch (error) {
        this.logger.error(`Post-call analysis failed for call ${call.id}: ${error instanceof Error ? error.message : error}`);
      }

      await this.calls.save(call);
      await this.campaigns.maybeCompleteCampaign(call.campaignId);
    } catch (error) {
      // placeCall can throw on infra errors (LiveKit/Plivo unreachable, etc.)
      // as opposed to a normal unanswered-call result. Without this, BullMQ
      // retries the job but the call row stays stuck on DISPATCHING forever,
      // even once BullMQ gives up — mark it FAILED once no retries are left.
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
