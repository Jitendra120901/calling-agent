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
import { GnaniSttService, type GnaniSttSession } from './gnani-stt.service';
import { GnaniTtsService, type GnaniTtsSession } from './gnani-tts.service';
import { GnaniLlmService, type ChatMessage } from './gnani-llm.service';
import { LiveKitTokenService } from './livekit-token.service';

const SAMPLE_RATE = 16000;
// Deliberately ~1s, not the conventional WebRTC 20ms frame size — see the
// comment on captureFrame() below for why small frames corrupt audio here.
const TTS_FRAME_SAMPLES = SAMPLE_RATE;
const TTS_FRAME_BYTES = TTS_FRAME_SAMPLES * 2; // 16-bit samples
const DEFAULT_VOICE = 'Shivani';

// Matches the opening line given in PRIYA_SYSTEM_PROMPT. Spoken directly
// (bypassing the LLM) the moment the caller's audio track goes live, so the
// call opens with Priya's introduction instead of silence. Without this, the
// callee hears nothing, says "Hello?" one or more times, and each one was
// being treated as a fresh turn — producing near-identical restatements of
// her introduction that sounded like a repeating loop.
const OPENING_LINE =
  'Namaste, main Priya bol rahi hoon, SpeciGo se baat kar rahi hoon. Kya main aapse do minute baat kar sakti hoon apne lab ke baare mein.';

// Display shape for the dashboard's call transcript viewer (public/app.js
// renderTranscript) — role values must be 'agent'/'user' (not the LLM
// message roles 'assistant'/'user') to match its existing CSS/markup.
export interface TranscriptTurn {
  role: 'agent' | 'user';
  message: string;
  time_in_call_secs: number;
}

export interface JoinCallResult {
  transcript: TranscriptTurn[];
}

/**
 * Joins a LiveKit room as "Priya" and runs the conversation loop for the
 * call's lifetime: caller audio -> Gnani STT -> Gnani LLM (Priya persona) ->
 * Gnani TTS -> published back into the room as Priya's voice.
 *
 * V1 scope, deliberately: no barge-in/interruption handling (turns are
 * processed strictly one at a time), and this only runs against the local
 * LiveKit server — there is no telephony (Plivo) wiring yet. See project
 * notes for the phased plan.
 */
@Injectable()
export class VoiceAgentService {
  private readonly logger = new Logger(VoiceAgentService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly tokenService: LiveKitTokenService,
    private readonly sttService: GnaniSttService,
    private readonly ttsService: GnaniTtsService,
    private readonly llmService: GnaniLlmService,
  ) {}

  /**
   * Resolves once the call ends (room disconnects). Intended to be awaited
   * from whatever triggers a call (a test script today; the dispatch
   * pipeline once Plivo/SIP wiring exists).
   */
  async joinCall(roomName: string, languageCode = 'hi-IN', voice = DEFAULT_VOICE): Promise<JoinCallResult> {
    const token = await this.tokenService.createAgentToken(roomName, 'priya');
    const liveKitUrl = this.config.getOrThrow<string>('LIVEKIT_URL');

    const history: ChatMessage[] = this.llmService.createConversation();
    const startedAtMs = Date.now();
    const transcript: TranscriptTurn[] = [];
    const recordTurn = (role: 'agent' | 'user', message: string) => {
      transcript.push({ role, message, time_in_call_secs: Math.round((Date.now() - startedAtMs) / 1000) });
    };

    // Serializes turns for THIS call only: a transcript arriving mid-reply
    // queues rather than runs concurrently, since Gnani TTS only allows one
    // request at a time per session. Declared before the STT session so the
    // transcript callback closes over this call's own queue, not shared
    // instance state — required for multiple concurrent calls to not
    // interfere with each other.
    let turnQueue: Promise<void> = Promise.resolve();
    let enqueueTurn: (text: string) => void = () => {};
    let greeted = false;

    const sttSession = await this.sttService.startSession(languageCode, (t) => {
      if (t.isFinal && t.text.trim()) {
        enqueueTurn(t.text);
      }
    });
    const ttsSession = await this.ttsService.startSession(voice);

    const audioSource = new AudioSource(SAMPLE_RATE, 1);
    const localTrack = LocalAudioTrack.createAudioTrack('priya-voice', audioSource);

    enqueueTurn = (text: string) => {
      turnQueue = turnQueue
        .then(() => this.handleTurn(text, history, recordTurn, ttsSession, audioSource, languageCode))
        .catch((err) => this.logger.error(`Turn failed: ${err.message}`));
    };

    const room = new Room();
    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind === TrackKind.KIND_AUDIO) {
        this.pipeCallerAudioToStt(track, sttSession).catch((err) =>
          this.logger.error(`Caller audio pipe failed: ${err.message}`),
        );
        // The caller's audio track only appears once they've actually
        // answered, so this is our signal to open the call — exactly once,
        // even if more audio tracks subscribe later.
        if (!greeted) {
          greeted = true;
          turnQueue = turnQueue
            .then(() => this.speakOpeningLine(history, recordTurn, ttsSession, audioSource, languageCode))
            .catch((err) => this.logger.error(`Opening line failed: ${err.message}`));
        }
      }
    });

    const ended = new Promise<void>((resolve) => {
      room.on(RoomEvent.Disconnected, () => resolve());
    });

    await room.connect(liveKitUrl, token, { autoSubscribe: true, dynacast: true });
    await room.localParticipant!.publishTrack(
      localTrack,
      new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }),
    );
    this.logger.log(`Priya joined room "${roomName}"`);

    await ended;
    sttSession.close();
    ttsSession.close();
    await room.disconnect();
    return { transcript };
  }

  private async pipeCallerAudioToStt(track: RemoteTrack, sttSession: GnaniSttSession): Promise<void> {
    const stream = new AudioStream(track, { sampleRate: SAMPLE_RATE, numChannels: 1, frameSizeMs: 32 });
    for await (const frame of stream) {
      const buf = Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
      sttSession.sendFrame(buf);
    }
  }

  private async speakOpeningLine(
    history: ChatMessage[],
    recordTurn: (role: 'agent' | 'user', message: string) => void,
    ttsSession: GnaniTtsSession,
    audioSource: AudioSource,
    languageCode: string,
  ): Promise<void> {
    history.push({ role: 'assistant', content: OPENING_LINE });
    recordTurn('agent', OPENING_LINE);
    this.logger.log(`Priya (opening): ${OPENING_LINE}`);
    await this.speak(OPENING_LINE, ttsSession, audioSource, languageCode);
  }

  private async handleTurn(
    userText: string,
    history: ChatMessage[],
    recordTurn: (role: 'agent' | 'user', message: string) => void,
    ttsSession: GnaniTtsSession,
    audioSource: AudioSource,
    languageCode: string,
  ): Promise<void> {
    history.push({ role: 'user', content: userText });
    recordTurn('user', userText);
    const reply = await this.llmService.reply(history);
    history.push({ role: 'assistant', content: reply });
    recordTurn('agent', reply);
    this.logger.log(`Priya: ${reply}`);
    await this.speak(reply, ttsSession, audioSource, languageCode);
  }

  private async speak(
    text: string,
    ttsSession: GnaniTtsSession,
    audioSource: AudioSource,
    languageCode: string,
  ): Promise<void> {
    let carry = Buffer.alloc(0);
    for await (const chunk of ttsSession.synthesize(text, languageCode)) {
      carry = Buffer.concat([carry, chunk]);
      while (carry.length >= TTS_FRAME_BYTES) {
        await this.captureFrame(audioSource, carry.subarray(0, TTS_FRAME_BYTES));
        carry = carry.subarray(TTS_FRAME_BYTES);
      }
    }
    if (carry.length > 0) {
      await this.captureFrame(audioSource, carry);
    }
  }

  /**
   * Captures one chunk of PCM as a single AudioFrame. Frame size matters: a
   * naive implementation that split audio into many small (~20ms) frames and
   * called captureFrame() once per frame produced badly corrupted audio
   * (confirmed by direct measurement — pitch shifted ~5x and clipped), even
   * though the data itself was correct. LiveKit's own reference example
   * (publish-wav) captures whole-second-sized frames instead, which measured
   * clean; TTS_FRAME_BYTES is sized to match that (~1s), not WebRTC's usual
   * 20ms convention. Do not shrink this without re-verifying with a
   * synthetic tone test (publish -> subscribe -> measure frequency/amplitude)
   * — distortion isn't reliably audible-sounding "wrong" on inspection, it
   * has to be measured.
   */
  private async captureFrame(audioSource: AudioSource, pcmBytes: Buffer): Promise<void> {
    const samples = pcmBytes.byteLength / 2;
    const int16 = new Int16Array(samples);
    for (let i = 0; i < samples; i++) int16[i] = pcmBytes.readInt16LE(i * 2);
    await audioSource.captureFrame(new AudioFrame(int16, SAMPLE_RATE, 1, samples));
  }
}
