import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoomServiceClient, SipClient } from 'livekit-server-sdk';
import type { AiRuntime } from './ai-provider';
import { VoiceAgentService, type TranscriptTurn } from './voice-agent.service';

export interface OutboundCallResult {
  answered: boolean;
  transcript: TranscriptTurn[];
  errorMessage: string | null;
  durationSeconds: number;
}

/**
 * Places one real outbound call: dials out over the Plivo SIP trunk while
 * Sneha (VoiceAgentService) sits in the same LiveKit room waiting for the
 * caller's audio to go live. Keeps telephony concerns (dialing, answer/
 * no-answer/busy, room cleanup) separate from the conversation loop itself.
 */
@Injectable()
export class OutboundCallService {
  private readonly logger = new Logger(OutboundCallService.name);
  private readonly sipClient: SipClient;
  private readonly roomService: RoomServiceClient;

  constructor(
    private readonly config: ConfigService,
    private readonly voiceAgent: VoiceAgentService,
  ) {
    // livekit-server-sdk's HTTP clients want http(s), not the ws(s) URL the
    // room-connect side (LiveKitTokenService's caller) uses.
    const httpUrl = this.config.getOrThrow<string>('LIVEKIT_URL').replace(/^ws/, 'http');
    const apiKey = this.config.getOrThrow<string>('LIVEKIT_API_KEY');
    const apiSecret = this.config.getOrThrow<string>('LIVEKIT_API_SECRET');
    this.sipClient = new SipClient(httpUrl, apiKey, apiSecret);
    this.roomService = new RoomServiceClient(httpUrl, apiKey, apiSecret);
  }

  /** Hangs up a live (or still-ringing) call by closing its room. Safe if the call already ended. */
  async hangUp(roomName: string): Promise<void> {
    await this.roomService.deleteRoom(roomName).catch(() => {});
  }

  async placeCall(
    toNumber: string,
    roomName: string,
    contactName?: string | null,
    hooks?: { onDemoRequested?: (transcript: TranscriptTurn[]) => void },
    ai?: AiRuntime,
  ): Promise<OutboundCallResult> {
    const trunkId = this.config.getOrThrow<string>('PLIVO_OUTBOUND_TRUNK_ID');
    const fromNumber = this.config.getOrThrow<string>('PLIVO_FROM_NUMBER');
    const startedAtMs = Date.now();

    let markAnswered!: () => void;
    const answered = new Promise<void>((resolve) => {
      markAnswered = resolve;
    });
    const joinCallPromise = this.voiceAgent.joinCall(roomName, 'hi-IN', undefined, contactName, answered, hooks, ai);
    // The result is awaited later; this just stops an early failure from becoming an unhandled rejection.
    joinCallPromise.catch(() => undefined);
    // Give Sneha a moment to connect and warm up her STT/TTS sessions before
    // the SIP leg actually rings — otherwise she can miss the first moment
    // of audio once the callee answers.
    await new Promise((resolve) => setTimeout(resolve, 2500));

    try {
      await this.sipClient.createSipParticipant(trunkId, toNumber, roomName, {
        fromNumber,
        participantIdentity: 'caller',
        playDialtone: true,
        // Block until the callee actually answers (or the dial definitively
        // fails) so we get a real answered/not-answered signal here, rather
        // than finding out asynchronously after we've already moved on.
        waitUntilAnswered: true,
      });
      // Brief settle time so the first syllable isn't clipped as audio bridges.
      setTimeout(markAnswered, 400);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown SIP dial error';
      this.logger.warn(`Call to ${toNumber} was not answered: ${message}`);
      // Nobody ever joined Sneha's room — force her out of it rather than
      // leaving her waiting there for the caller's audio track forever.
      await this.roomService.deleteRoom(roomName).catch(() => {});
      const result = await joinCallPromise.catch(() => ({ transcript: [] as TranscriptTurn[] }));
      return {
        answered: false,
        transcript: result.transcript,
        errorMessage: message,
        durationSeconds: Math.round((Date.now() - startedAtMs) / 1000),
      };
    }

    const result = await joinCallPromise;
    // Closing the room is what hangs the phone line up when our side finishes first.
    await this.roomService.deleteRoom(roomName).catch(() => undefined);
    return {
      answered: true,
      transcript: result.transcript,
      errorMessage: result.failure ?? null,
      durationSeconds: Math.round((Date.now() - startedAtMs) / 1000),
    };
  }
}
