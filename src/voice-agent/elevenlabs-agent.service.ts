import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
  TrackSource,
  type RemoteTrack,
} from '@livekit/rtc-node';
import { ElevenLabsAgentSession } from './elevenlabs-agent.session';
import { LiveKitTokenService } from './livekit-token.service';
import type { JoinCallResult, TranscriptTurn } from './voice-agent.service';

const SAMPLE_RATE = 16000;
// ~1s frames: smaller ones corrupt audio in @livekit/rtc-node (see VoiceAgentService.captureFrame).
const FRAME_BYTES = SAMPLE_RATE * 2;
// How long after the last audio chunk we treat the agent's sentence as finished and play the tail.
const FLUSH_AFTER_MS = 250;

/**
 * Runs a phone call entirely through an ElevenLabs agent: the caller's audio goes
 * to the agent and the agent's voice comes back into the call. The agent's own
 * prompt, voice, language and end-of-call behaviour apply; only the transcript
 * is collected here.
 */
@Injectable()
export class ElevenLabsAgentService {
  private readonly logger = new Logger(ElevenLabsAgentService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly tokenService: LiveKitTokenService,
  ) {}

  async run(
    roomName: string,
    opts: { apiKey: string; agentId: string; contactName?: string | null; answered: Promise<void> },
  ): Promise<JoinCallResult> {
    const token = await this.tokenService.createAgentToken(roomName, 'priya');
    const liveKitUrl = this.config.getOrThrow<string>('LIVEKIT_URL');

    const startedAtMs = Date.now();
    const transcript: TranscriptTurn[] = [];
    const record = (role: 'agent' | 'user', message: string) =>
      transcript.push({ role, message, time_in_call_secs: Math.round((Date.now() - startedAtMs) / 1000) });

    const audioSource = new AudioSource(SAMPLE_RATE, 1);
    const localTrack = LocalAudioTrack.createAudioTrack('agent-voice', audioSource);
    const session = new ElevenLabsAgentSession();
    const room = new Room();

    let callerLive = false;
    let failure: string | undefined;
    let outCarry = Buffer.alloc(0);
    let oddByte: Buffer | null = null;
    let flushTimer: NodeJS.Timeout | undefined;
    let writes: Promise<void> = Promise.resolve();

    const play = (pcm: Buffer) => {
      writes = writes
        .then(() => this.captureFrame(audioSource, pcm))
        .catch((err) => this.logger.error(`Could not play agent audio: ${err.message}`));
    };
    const flush = () => {
      if (outCarry.length >= 2) {
        play(outCarry.subarray(0, outCarry.length - (outCarry.length % 2)));
      }
      outCarry = Buffer.alloc(0);
    };
    const onAgentAudio = (chunk: Buffer) => {
      let data = chunk;
      if (oddByte) {
        data = Buffer.concat([oddByte, data]);
        oddByte = null;
      }
      if (data.length % 2 !== 0) {
        oddByte = data.subarray(data.length - 1);
        data = data.subarray(0, data.length - 1);
      }
      outCarry = Buffer.concat([outCarry, data]);
      while (outCarry.length >= FRAME_BYTES) {
        play(outCarry.subarray(0, FRAME_BYTES));
        outCarry = outCarry.subarray(FRAME_BYTES);
      }
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(flush, FLUSH_AFTER_MS);
    };

    const ended = new Promise<void>((resolve) => room.on(RoomEvent.Disconnected, () => resolve()));
    const endCall = () => {
      room.disconnect().catch((err) => this.logger.error(`Room disconnect failed: ${err.message}`));
    };

    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind !== TrackKind.KIND_AUDIO) return;
      void (async () => {
        const stream = new AudioStream(track, { sampleRate: SAMPLE_RATE, numChannels: 1, frameSizeMs: 32 });
        for await (const frame of stream) {
          // Ringback before pickup must not reach the agent.
          if (!callerLive) continue;
          session.sendAudio(Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength));
        }
      })().catch((err) => this.logger.error(`Caller audio pipe failed: ${err.message}`));
    });
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      if (participant.identity === 'caller') endCall();
    });

    await room.connect(liveKitUrl, token, { autoSubscribe: true, dynacast: true });
    await room.localParticipant!.publishTrack(localTrack, new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }));
    this.logger.log(`Agent bridge joined room "${roomName}"`);

    // Only start the agent once the call is really answered, so it doesn't greet a ringing phone.
    void opts.answered.then(async () => {
      try {
        const name = (opts.contactName ?? '').trim();
        await session.connect(opts.apiKey, opts.agentId, { name, customer_name: name }, {
          onAudio: onAgentAudio,
          onUserText: (t) => record('user', t),
          onAgentText: (t) => record('agent', t),
          onInterrupt: () => {
            // The caller spoke over the agent: drop what has not played yet.
            audioSource.clearQueue();
            if (flushTimer) clearTimeout(flushTimer);
            outCarry = Buffer.alloc(0);
            oddByte = null;
          },
          onClose: (reason) => {
            this.logger.log(`Agent conversation ended (${reason})`);
            flush();
            // Let the last words play out, then hang up.
            setTimeout(endCall, 1500);
          },
        });
        callerLive = true;
        this.logger.log(`Connected to ElevenLabs agent (conversation ${session.conversationId})`);
      } catch (error) {
        failure = error instanceof Error ? error.message : 'Could not reach the ElevenLabs agent';
        this.logger.error(`ElevenLabs agent unavailable: ${failure}`);
        endCall();
      }
    });

    await ended;
    if (flushTimer) clearTimeout(flushTimer);
    session.close();
    await room.disconnect().catch(() => undefined);
    return { transcript, failure };
  }

  private async captureFrame(audioSource: AudioSource, pcmBytes: Buffer): Promise<void> {
    const samples = pcmBytes.byteLength / 2;
    const int16 = new Int16Array(samples);
    for (let i = 0; i < samples; i++) int16[i] = pcmBytes.readInt16LE(i * 2);
    await audioSource.captureFrame(new AudioFrame(int16, SAMPLE_RATE, 1, samples));
  }
}
