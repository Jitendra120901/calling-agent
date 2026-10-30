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
import { Request } from 'express';
import { CallStatus } from '../calls/call.entity';
import { CallsService } from '../calls/calls.service';
import { ElevenLabsService } from '../elevenlabs/elevenlabs.service';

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

    return { received: true, matched: true };
  }
}
