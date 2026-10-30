import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';

export interface InitiateCallParams {
  toNumber: string;
  agentId: string;
  agentPhoneNumberId: string;
  dynamicVariables?: Record<string, string | number | boolean | null>;
}

export interface InitiateCallResult {
  success: boolean;
  conversationId?: string;
  callSid?: string;
  message?: string;
}

// Signature header looks like: t=1700000000,v0=<hex hmac>
// See https://elevenlabs.io/docs/conversational-ai/workflows/post-call-webhooks
const SIGNATURE_TOLERANCE_SECONDS = 30 * 60;

@Injectable()
export class ElevenLabsService {
  private readonly logger = new Logger(ElevenLabsService.name);
  private readonly apiKey: string;
  private readonly webhookSecret: string;
  private readonly baseUrl = 'https://api.elevenlabs.io/v1';

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.required('ELEVENLABS_API_KEY');
    this.webhookSecret = this.required('ELEVENLABS_WEBHOOK_SECRET');
  }

  private required(key: string): string {
    const value = this.config.get<string>(key);
    if (!value) {
      throw new InternalServerErrorException(`Missing required env var: ${key}`);
    }
    return value;
  }

  async initiateOutboundCall(params: InitiateCallParams): Promise<InitiateCallResult> {
    const response = await fetch(`${this.baseUrl}/convai/twilio/outbound-call`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': this.apiKey,
      },
      body: JSON.stringify({
        agent_id: params.agentId,
        agent_phone_number_id: params.agentPhoneNumberId,
        to_number: params.toNumber,
        conversation_initiation_client_data: params.dynamicVariables
          ? { dynamic_variables: params.dynamicVariables }
          : undefined,
      }),
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      this.logger.error(`Outbound call failed (${response.status}): ${JSON.stringify(body)}`);
      return {
        success: false,
        message: body?.detail ?? body?.message ?? `ElevenLabs returned ${response.status}`,
      };
    }

    return {
      success: true,
      conversationId: body?.conversation_id,
      callSid: body?.callSid ?? body?.call_sid,
    };
  }

  /**
   * Verifies the `ElevenLabs-Signature` header on a post-call webhook.
   * Must be called with the exact raw request body bytes — not a
   * re-serialized/parsed version — or the HMAC will never match.
   */
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    if (!signatureHeader) {
      return false;
    }

    const parts = Object.fromEntries(
      signatureHeader.split(',').map((part) => {
        const [key, value] = part.split('=');
        return [key, value];
      }),
    );

    const timestamp = parts['t'];
    const hash = parts['v0'];

    if (!timestamp || !hash) {
      return false;
    }

    const age = Math.floor(Date.now() / 1000) - Number(timestamp);
    if (!Number.isFinite(age) || Math.abs(age) > SIGNATURE_TOLERANCE_SECONDS) {
      this.logger.warn('ElevenLabs webhook signature rejected: timestamp outside tolerance');
      return false;
    }

    const expected = createHmac('sha256', this.webhookSecret)
      .update(`${timestamp}.${rawBody.toString('utf8')}`)
      .digest('hex');

    const expectedBuf = Buffer.from(expected, 'utf8');
    const actualBuf = Buffer.from(hash, 'utf8');

    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }

    return timingSafeEqual(expectedBuf, actualBuf);
  }
}
