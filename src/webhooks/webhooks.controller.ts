import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { CallStatus } from '../calls/call.entity';
import { CallsService } from '../calls/calls.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { ElevenLabsService } from '../elevenlabs/elevenlabs.service';
import { LeadsService } from '../leads/leads.service';

interface DataCollectionResult {
  value?: unknown;
}

interface PostCallTranscriptionPayload {
  type: string;
  data: {
    conversation_id: string;
    status?: string;
    transcript?: unknown[];
    metadata?: { call_duration_secs?: number };
    analysis?: {
      transcript_summary?: string;
      call_successful?: boolean | string;
      data_collection_results?: Record<string, DataCollectionResult>;
      [key: string]: unknown;
    };
  };
}

@Controller('webhooks/elevenlabs')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly elevenLabs: ElevenLabsService,
    private readonly callsService: CallsService,
    private readonly leads: LeadsService,
    private readonly config: ConfigService,
    private readonly campaigns: CampaignsService,
  ) {}

  @Post('post-call')
  @HttpCode(HttpStatus.OK)
  async handlePostCall(
    @Req() request: RawBodyRequest<Request>,
    @Headers('elevenlabs-signature') signature: string | undefined,
  ) {
    const rawBody = request.rawBody;
    if (!rawBody) {
      throw new BadRequestException('Raw body not captured — check main.ts rawBody config');
    }

    if (!this.elevenLabs.verifyWebhookSignature(rawBody, signature)) {
      this.logger.warn('Rejected post-call webhook with invalid signature');
      throw new BadRequestException('Invalid signature');
    }

    const payload = JSON.parse(rawBody.toString('utf8')) as PostCallTranscriptionPayload;

    if (payload.type !== 'post_call_transcription') {
      return { received: true, ignored: payload.type };
    }

    const { conversation_id, transcript, analysis, metadata, status } = payload.data;

    const call = await this.callsService.findByConversationId(conversation_id);
    if (!call) {
      this.logger.warn(`No call found for conversation_id ${conversation_id}`);
      return { received: true, matched: false };
    }

    call.status = status === 'failed' ? CallStatus.FAILED : CallStatus.COMPLETED;
    call.transcript = transcript ?? null;
    call.analysis = analysis ?? null;
    call.summary = analysis?.transcript_summary ?? null;
    call.callSuccessful =
      typeof analysis?.call_successful === 'boolean'
        ? analysis.call_successful
        : analysis?.call_successful === 'success'
          ? true
          : analysis?.call_successful === 'failure'
            ? false
            : null;
    call.durationSeconds = metadata?.call_duration_secs ?? null;
    call.completedAt = new Date();

    await this.callsService.save(call);
    await this.campaigns.maybeCompleteCampaign(call.campaignId);

    await this.maybeBookDemo(call, conversation_id, analysis?.data_collection_results);

    return { received: true, matched: true };
  }

  private async maybeBookDemo(
    call: { contact?: { name?: string | null; phoneNumber: string } | null; campaign?: { name: string } | null; summary?: string | null },
    conversationId: string,
    dataCollectionResults?: Record<string, DataCollectionResult>,
  ): Promise<void> {
    const field = (key: string): string =>
      typeof dataCollectionResults?.[key]?.value === 'string' ? (dataCollectionResults[key].value as string).trim() : '';
    const wantsDemo = dataCollectionResults?.wants_demo?.value === true;

    if (!wantsDemo) {
      return;
    }

    const customerName = field('customer_name') || call.contact?.name || 'Unknown caller';
    const labName = field('lab_name');
    const area = field('area');
    const currentSoftware = field('current_software');
    const callbackPhone = field('callback_phone');
    const email = field('customer_email');
    const phone = this.toIndianLocalNumber(callbackPhone || call.contact?.phoneNumber || '');

    if (!email) {
      this.logger.warn(
        `Skipping demo lead for conversation ${conversationId}: no email was collected (SpeciGo's contact-us API requires one)`,
      );
      return;
    }

    const publicAppUrl = this.config.get<string>('PUBLIC_APP_URL');
    const conversationLink = publicAppUrl ? `${publicAppUrl}/calls.html?conversationId=${conversationId}` : null;

    const messageLines = [
      'Lead generated via SpeciGo AI outbound sales call.',
      area ? `Area: ${area}` : null,
      labName ? `Lab: ${labName}` : 'Lab: not yet using a lab management system',
      currentSoftware ? `Currently using: ${currentSoftware}` : null,
      call.summary ? `Call summary: ${call.summary}` : null,
      conversationLink ? `Conversation details: ${conversationLink}` : null,
    ].filter((line): line is string => Boolean(line));

    try {
      await this.leads.submitDemoRequest({
        name: customerName,
        phone,
        email,
        organisationName: labName || 'Not provided',
        message: messageLines.join('\n'),
      });
    } catch (error) {
      this.logger.error(
        `Failed to submit demo lead for conversation ${conversationId}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  private toIndianLocalNumber(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    return digits.length > 10 ? digits.slice(-10) : digits;
  }
}
