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
import { GnaniTtsService } from './gnani-tts.service';
import { ElevenLabsTtsService } from './elevenlabs-tts.service';
import { ElevenLabsAgentService } from './elevenlabs-agent.service';
import { SarvamSttService } from './sarvam-stt.service';
import { SarvamTtsService } from './sarvam-tts.service';
import { resolveAiProviders, type AiKeys, type AiRuntime, type TtsProvider } from './ai-provider';
import { GnaniLlmService, type ChatMessage } from './gnani-llm.service';
import { LiveKitTokenService } from './livekit-token.service';

const SAMPLE_RATE = 16000;
// Deliberately ~1s, not the conventional WebRTC 20ms frame size — see the
// comment on captureFrame() below for why small frames corrupt audio here.
const TTS_FRAME_SAMPLES = SAMPLE_RATE;
const TTS_FRAME_BYTES = TTS_FRAME_SAMPLES * 2; // 16-bit samples
const DEFAULT_VOICE = 'Lakshmidevi';

// After the caller finishes a sentence, wait this long for them to continue
// before replying — people pause mid-thought, and answering the first half
// of a sentence feels like being talked over.
const TURN_DELAY_MS = 300;
// Energy-based "caller is talking over Neha" detector (16-bit PCM RMS).
// Phone-line noise sits well below this; normal speech well above.
const LOUD_RMS_THRESHOLD = 700;
const LOUD_FRAMES_TO_INTERRUPT = 8; // 8 x 32ms frames ≈ 250ms of sustained speech
const PLAYOUT_WAIT_TIMEOUT_MS = 15000;

// The call's first line is spoken directly (bypassing the LLM) the moment the
// caller's audio track goes live. Without it the callee hears silence, says
// "Hello?" repeatedly, and each one was treated as a fresh turn.
// With a known contact name the call opens by confirming who answered; the
// LLM then handles the introduction once they confirm.
function buildOpeningLine(contactName?: string | null): string {
  const name = contactName
    ?.trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return name
    ? `Namaste, kya meri baat ${name} ji se ho rahi hai?`
    : 'Namaste, main Neha bol rahi hoon, SpeciGo Pathology Software se. Kya abhi aapke paas do minute hain?';
}

// Short "I'm listening" sounds ("haan", "ji", "ok", "hmm"). Said while Neha is
// talking they are nods, not interruptions: cutting her off for each one made
// her stop mid-sentence and then restart her point after answering the nod.
const BACKCHANNEL_WORDS = new Set([
  'हाँ', 'हां', 'हाँजी', 'हांजी', 'जी', 'जीजी', 'ओके', 'ओके।', 'ठीक', 'है', 'सही', 'अच्छा', 'अच्छी', 'बिल्कुल',
  'हम्म', 'हम', 'ह्म्म', 'हूँ', 'ना', 'तो', 'ok', 'okay', 'yes', 'yeah', 'yep', 'hmm', 'hm', 'mm', 'mhm', 'right',
  'sure', 'accha', 'achha', 'haan', 'ha', 'ji', 'theek', 'thik', 'hai', 'sahi', 'uh', 'um',
]);

function isBackchannel(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[।.,!?'"…-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return words.length > 0 && words.length <= 3 && words.every((w) => BACKCHANNEL_WORDS.has(w));
}

// A clear refusal: the polite goodbye is hung up on right after.
const NOT_INTERESTED_TEXT =
  /interest\s*नहीं|इंटरेस्ट\s*नहीं|not\s+interested|no\s+interest|don'?t\s+call|do\s+not\s+call|कॉल\s*मत|फोन\s*मत|फ़ोन\s*मत|मत\s*करिए|मत\s*करो/i;

// The caller is leaving ("bye", "रख रहा हूँ"): answer politely, then hang up.
const CALLER_LEAVING = /\bbye\b|goodbye|अलविदा|रख\s*(रहा|रही)\s*हूँ|रखता\s*हूँ|रखती\s*हूँ/i;

// A bare "hello?" during the opening line is just the callee greeting back —
// not an answer — so it must not trigger a reply. Anything else (e.g. "haan")
// is a real answer and is kept, to be handled right after the opening.
const GREETING_ONLY = /^(hello+|hallo|helo|hi|hey|namaste|namaskar|हेलो|हैलो|हेल्लो|नमस्ते|नमस्कार)[\s?.!,।]*$/i;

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
  // Set when the AI behind the call could not be reached (the caller got no conversation).
  failure?: string;
}

/** Provider-neutral voice: yields raw 16-bit mono 16kHz PCM per utterance. */
interface TtsSession {
  synthesize(text: string, languageCode: string): AsyncGenerator<Buffer>;
  close(): void;
}

/**
 * Uses the primary voice, and if it fails before producing any audio (bad key,
 * exhausted quota, outage) quietly falls back to the secondary so the caller
 * never gets dead air.
 */
class FallbackTtsSession implements TtsSession {
  private secondary: TtsSession | null = null;

  constructor(
    private readonly primary: TtsSession,
    private readonly openSecondary: () => Promise<TtsSession>,
    private readonly log: Logger,
  ) {}

  async *synthesize(text: string, languageCode: string): AsyncGenerator<Buffer> {
    let produced = false;
    try {
      for await (const chunk of this.primary.synthesize(text, languageCode)) {
        produced = true;
        yield chunk;
      }
      return;
    } catch (err) {
      if (produced) throw err;
      this.log.warn(`Primary voice failed (${(err as Error).message}); using backup voice`);
    }
    this.secondary ??= await this.openSecondary();
    yield* this.secondary.synthesize(text, languageCode);
  }

  close(): void {
    this.primary.close();
    this.secondary?.close();
  }
}

/** Provider-neutral speech recognition for a call. */
interface SttSession {
  sendFrame(frame: Buffer): void;
  close(): void;
}

type RecordTurn = (role: 'agent' | 'user', message: string) => void;

/** Mutable per-call conversation state shared by the audio/STT/turn handlers. */
interface CallState {
  // True from when Neha starts speaking until her audio has actually played out.
  speaking: boolean;
  // Set when the caller talks over Neha; makes speak() stop and drain.
  interrupted: boolean;
  // The previous reply was cut off — the LLM should know the caller didn't hear all of it.
  lastReplyInterrupted: boolean;
  // The opening line is not interruptible (the caller's first "hello?" is not a real barge-in).
  opening: boolean;
  // Transcript text received but not yet turned into a reply (waiting out TURN_DELAY_MS).
  pendingText: string;
  debounce: NodeJS.Timeout | null;
  // Bumped on every new caller transcript so an in-flight reply can tell it's gone stale.
  version: number;
  // True once the callee has actually picked up. Before that the SIP leg is only
  // ringing/playing a dial tone, so speaking or listening would be wasted.
  answered: boolean;
  // Consecutive LLM failures — one is retried politely, a second ends the call.
  llmFailures: number;
  endCall: () => void;
  // The caller agreed to a demo: fires once, while the call is still going.
  demoSent: boolean;
  onDemo: (() => void) | null;
  // A nod ("haan") heard while she was talking; answered afterwards only if her line ended in a question.
  deferredAck: string;
  replayAck: (text: string) => void;
  // Timing diagnostics: when the caller was last audibly speaking.
  lastVoiceAt: number;
  // Which AI this call runs on and the keys to use (saved from the website, else the server's).
  ai: AiRuntime;
}

/**
 * Joins a LiveKit room as "Neha" and runs the conversation loop for the
 * call's lifetime: caller audio -> Gnani STT -> Gnani LLM (Neha persona) ->
 * Gnani TTS -> published back into the room as Neha's voice.
 *
 * Turn-taking: replies wait TURN_DELAY_MS for the caller to finish, drop if
 * the caller keeps talking, and Neha stops mid-sentence when interrupted.
 */
@Injectable()
export class VoiceAgentService {
  private readonly logger = new Logger(VoiceAgentService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly tokenService: LiveKitTokenService,
    private readonly sttService: GnaniSttService,
    private readonly ttsService: GnaniTtsService,
    private readonly elevenLabsTts: ElevenLabsTtsService,
    private readonly sarvamStt: SarvamSttService,
    private readonly sarvamTts: SarvamTtsService,
    private readonly agentCall: ElevenLabsAgentService,
    private readonly llmService: GnaniLlmService,
  ) {}

  /**
   * Resolves once the call ends (room disconnects). Intended to be awaited
   * from whatever triggers a call (a test script today; the dispatch
   * pipeline once Plivo/SIP wiring exists).
   */
  async joinCall(
    roomName: string,
    languageCode = 'hi-IN',
    voice = DEFAULT_VOICE,
    contactName?: string | null,
    // Resolves when the callee picks up; Neha only speaks and listens after that.
    answered: Promise<void> = Promise.resolve(),
    hooks: { onDemoRequested?: (transcript: TranscriptTurn[]) => void } = {},
    aiRuntime?: AiRuntime,
  ): Promise<JoinCallResult> {
    // A complete ElevenLabs agent runs the whole conversation itself.
    if (aiRuntime?.providers.name === 'elevenlabs_agent') {
      const { elevenlabsAgent, elevenlabsAgentId } = aiRuntime.keys;
      if (!elevenlabsAgent || !elevenlabsAgentId) {
        throw new Error('The ElevenLabs agent is not set up: add its API key and agent ID in AI Settings.');
      }
      return this.agentCall.run(roomName, { apiKey: elevenlabsAgent, agentId: elevenlabsAgentId, contactName, answered });
    }

    const token = await this.tokenService.createAgentToken(roomName, 'priya');
    const liveKitUrl = this.config.getOrThrow<string>('LIVEKIT_URL');

    const history: ChatMessage[] = this.llmService.createConversation(contactName);
    const openingLine = buildOpeningLine(contactName);
    const startedAtMs = Date.now();
    const transcript: TranscriptTurn[] = [];
    const recordTurn: RecordTurn = (role, message) => {
      transcript.push({ role, message, time_in_call_secs: Math.round((Date.now() - startedAtMs) / 1000) });
    };

    const state: CallState = {
      speaking: false,
      interrupted: false,
      lastReplyInterrupted: false,
      opening: false,
      pendingText: '',
      debounce: null,
      version: 0,
      answered: false,
      llmFailures: 0,
      endCall: () => {},
      demoSent: false,
      onDemo: null,
      deferredAck: '',
      replayAck: () => {},
      lastVoiceAt: 0,
      ai: aiRuntime ?? { providers: resolveAiProviders((k) => this.config.get<string>(k)), keys: {} },
    };

    const audioSource = new AudioSource(SAMPLE_RATE, 1);
    const localTrack = LocalAudioTrack.createAudioTrack('priya-voice', audioSource);

    // Serializes turns for THIS call only: a reply queues behind the previous
    // one rather than running concurrently, since Gnani TTS only allows one
    // request at a time per session. Closes over this call's own queue, not
    // shared instance state — required for concurrent calls not to interfere.
    let turnQueue: Promise<void> = Promise.resolve();
    let ttsSession!: TtsSession;

    const enqueue = (task: () => Promise<void>, label: string) => {
      turnQueue = turnQueue.then(task).catch((err) => this.logger.error(`${label} failed: ${err.message}`));
    };

    const bargeIn = () => {
      if (!state.speaking || state.interrupted || state.opening) return;
      state.interrupted = true;
      audioSource.clearQueue();
      this.logger.log('Caller interrupted Neha — stopping playback');
    };

    const { providers, keys } = state.ai;
    this.logger.log(`AI provider: ${providers.name} (listening ${providers.stt}, replies ${providers.llm}, voice ${providers.tts})`);
    const startStt = providers.stt === 'sarvam' ? this.sarvamStt : this.sttService;
    const sttSession: SttSession = await startStt.startSession(languageCode, (t) => {
      const text = t.text.trim();
      if (!text) return;
      if (state.opening && GREETING_ONLY.test(text)) return;

      // A nod while she is talking ("हाँ", "जी") is not an interruption and not a new
      // turn. If it lands as the answer to a question she is just finishing, it is
      // replayed once she stops (see speak()).
      if (state.speaking && !state.opening && isBackchannel(text)) {
        if (t.isFinal) state.deferredAck = text;
        return;
      }
      // Real interruptions need actual words, not a breath or a single syllable.
      if (text.length >= 5 || text.split(/\s+/).length >= 2) bargeIn();
      if (!t.isFinal) return;
      this.logger.log(`Heard "${text}" (${state.lastVoiceAt ? Date.now() - state.lastVoiceAt : '?'}ms after caller stopped speaking)`);

      state.version += 1;
      state.pendingText = `${state.pendingText} ${text}`.trim();
      if (state.debounce) clearTimeout(state.debounce);
      state.debounce = setTimeout(() => {
        const fullText = state.pendingText;
        state.pendingText = '';
        state.debounce = null;
        enqueue(() => this.handleTurn(fullText, history, recordTurn, state, ttsSession, audioSource, languageCode), 'Turn');
      }, TURN_DELAY_MS);
    }, keys[providers.stt]);
    ttsSession = await this.openTts(providers.tts, voice, keys);
    state.onDemo = hooks.onDemoRequested ? () => hooks.onDemoRequested!([...transcript]) : null;
    state.replayAck = (text: string) => {
      this.logger.log(`Heard "${text}" (nod given while she was finishing a question)`);
      state.version += 1;
      enqueue(() => this.handleTurn(text, history, recordTurn, state, ttsSession, audioSource, languageCode), 'Turn');
    };

    const room = new Room();
    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind === TrackKind.KIND_AUDIO) {
        this.pipeCallerAudioToStt(track, sttSession, state, providers.stt === 'sarvam' ? () => {} : bargeIn).catch((err) =>
          this.logger.error(`Caller audio pipe failed: ${err.message}`),
        );
      }
    });

    // A LiveKit room doesn't close itself just because the SIP participant
    // (the caller) hangs up — other participants (Neha) stay connected
    // until the room is explicitly closed or an idle-room timeout elsewhere
    // eventually kicks in. Without this, joinCall() never resolves after a
    // real call ends, leaving the Call row stuck on DISPATCHING/COMPLETED
    // never gets set, and the campaign stuck RUNNING indefinitely.
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      if (participant.identity === 'caller') {
        room.disconnect().catch((err) => this.logger.error(`Room disconnect failed: ${err.message}`));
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
    this.logger.log(`Neha joined room "${roomName}"`);
    state.endCall = () => {
      room.disconnect().catch((err) => this.logger.error(`Room disconnect failed: ${err.message}`));
    };

    // The caller's audio track appears as soon as the dial tone starts, not when
    // they answer — so opening on track subscription made Neha greet an empty,
    // ringing line. Open only once the call is really answered.
    void answered.then(() => {
      state.answered = true;
      this.logger.log('Call answered — opening the conversation');
      enqueue(
        () => this.speakOpeningLine(openingLine, history, recordTurn, state, ttsSession, audioSource, languageCode),
        'Opening line',
      );
    });

    await ended;
    if (state.debounce) clearTimeout(state.debounce);
    sttSession.close();
    ttsSession.close();
    await room.disconnect();
    return { transcript };
  }

  /** The chosen voice, with a different provider as backup so a failure never means silence. */
  private async openTts(provider: TtsProvider, gnaniVoice: string, keys: AiKeys): Promise<TtsSession> {
    const gnani = () => this.ttsService.startSession(gnaniVoice, keys.gnani);
    const elevenLabs = () => this.elevenLabsTts.startSession(keys.elevenlabs);
    if (provider === 'gnani') return gnani();
    if (provider === 'sarvam') return new FallbackTtsSession(await this.sarvamTts.startSession('hi-IN', keys.sarvam), elevenLabs, this.logger);
    return new FallbackTtsSession(await elevenLabs(), gnani, this.logger);
  }

  private async pipeCallerAudioToStt(
    track: RemoteTrack,
    sttSession: SttSession,
    state: CallState,
    onSustainedSpeech: () => void,
  ): Promise<void> {
    const stream = new AudioStream(track, { sampleRate: SAMPLE_RATE, numChannels: 1, frameSizeMs: 32 });
    let loudFrames = 0;
    for await (const frame of stream) {
      // Ringback/dial-tone audio before pickup must not reach STT or barge-in.
      if (!state.answered) continue;
      const buf = Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
      sttSession.sendFrame(buf);

      let sumSquares = 0;
      for (let i = 0; i < frame.data.length; i++) sumSquares += frame.data[i] * frame.data[i];
      const rms = Math.sqrt(sumSquares / frame.data.length);
      if (rms > LOUD_RMS_THRESHOLD) state.lastVoiceAt = Date.now();
      loudFrames = rms > LOUD_RMS_THRESHOLD ? loudFrames + 1 : Math.max(0, loudFrames - 1);
      if (loudFrames >= LOUD_FRAMES_TO_INTERRUPT) {
        loudFrames = 0;
        onSustainedSpeech();
      }
    }
  }

  private async speakOpeningLine(
    line: string,
    history: ChatMessage[],
    recordTurn: RecordTurn,
    state: CallState,
    ttsSession: TtsSession,
    audioSource: AudioSource,
    languageCode: string,
  ): Promise<void> {
    history.push({ role: 'assistant', content: line });
    recordTurn('agent', line);
    this.logger.log(`Neha (opening): ${line}`);
    state.opening = true;
    try {
      await this.speak(line, state, ttsSession, audioSource, languageCode);
    } finally {
      state.opening = false;
    }
  }

  private async handleTurn(
    userText: string,
    history: ChatMessage[],
    recordTurn: RecordTurn,
    state: CallState,
    ttsSession: TtsSession,
    audioSource: AudioSource,
    languageCode: string,
  ): Promise<void> {
    const version = state.version;
    const turnStartedAt = Date.now();

    if (state.lastReplyInterrupted) {
      state.lastReplyInterrupted = false;
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].role === 'assistant') {
          history[i] = { role: 'assistant', content: `${history[i].content} [customer interrupted here]` };
          break;
        }
      }
    }

    history.push({ role: 'user', content: userText });
    recordTurn('user', userText);
    let reply: string;
    try {
      reply = await this.llmService.reply(history, state.ai);
      state.llmFailures = 0;
    } catch (err) {
      state.llmFailures += 1;
      this.logger.error(`LLM reply failed (${state.llmFailures} in a row): ${(err as Error).message}`);
      // Never leave the caller in dead air: ask them to repeat once, and if the
      // model is still unavailable, apologise and end the call.
      const giveUp = state.llmFailures >= 2;
      const fallback = giveUp
        ? 'Maaf kijiye, abhi hamare system mein thodi dikkat aa rahi hai. Main aapko thodi der mein dobara call karti hoon. Dhanyavaad.'
        : 'Maaf kijiye, awaaz thodi clear nahi aayi. Kya aap ek baar phir bolenge?';
      recordTurn('agent', fallback);
      await this.speak(fallback, state, ttsSession, audioSource, languageCode);
      if (giveUp) state.endCall();
      return;
    }

    // The caller kept talking while the LLM was thinking — this reply answers
    // an outdated version of what they said. Drop it; the newer transcript
    // already has its own turn queued.
    if (state.version !== version) {
      this.logger.log('Dropped a stale reply — caller kept talking');
      return;
    }

    // The model marks its closing line with [[END]]; the caller saying goodbye also ends the call.
    // Markers are only honoured at the right moment: a premature one (the model rushing ahead)
    // must not post a lead to the sales team or hang up on the caller.
    const prevAgentLine = [...history].reverse().find((m) => m.role === 'assistant')?.content ?? '';
    const justAskedTime = /किस\s*समय|कब\s*(कॉल|बात)|कौन\s*सा\s*समय/.test(prevAgentLine);
    const justAskedAnythingElse = /और\s*जानकारी|कुछ\s*और/.test(prevAgentLine);
    const leadMarker = reply.includes('[[LEAD]]') && justAskedTime;
    const wantsToEnd =
      (reply.includes('[[END]]') && (justAskedAnythingElse || NOT_INTERESTED_TEXT.test(userText))) || CALLER_LEAVING.test(userText);
    const demoAgreed = leadMarker;
    reply = reply
      .replace(/\s*\[\[(END|LEAD)\]\]\s*/g, ' ')
      .replace(/\s+([।.?!,])/g, '$1') // no stray space before punctuation where a marker sat
      .trim();

    history.push({ role: 'assistant', content: reply });
    recordTurn('agent', reply);
    if (demoAgreed && !state.demoSent) {
      state.demoSent = true;
      this.logger.log('Caller agreed to a demo — sending the lead now');
      state.onDemo?.();
    }
    this.logger.log(`Neha: ${reply} (LLM ${Date.now() - turnStartedAt}ms)`);
    await this.speak(reply, state, ttsSession, audioSource, languageCode);
    if (wantsToEnd) {
      // Let the last word land before hanging up.
      await new Promise((resolve) => setTimeout(resolve, 800));
      this.logger.log('Conversation finished — ending the call');
      state.endCall();
    }
  }

  /**
   * Speaks one utterance. Stops playing (but keeps draining the TTS socket,
   * which Gnani requires before the next request) if the caller interrupts,
   * and only reports done once the audio has actually finished playing out —
   * captureFrame() returns well before that, which would otherwise make the
   * barge-in detector think Neha had gone quiet while she was still talking.
   */
  private async speak(
    text: string,
    state: CallState,
    ttsSession: TtsSession,
    audioSource: AudioSource,
    languageCode: string,
  ): Promise<void> {
    state.speaking = true;
    state.interrupted = false;
    state.deferredAck = '';
    try {
      let carry = Buffer.alloc(0);
      for await (const chunk of ttsSession.synthesize(text, languageCode)) {
        if (state.interrupted) continue;
        carry = Buffer.concat([carry, chunk]);
        while (carry.length >= TTS_FRAME_BYTES && !state.interrupted) {
          await this.captureFrame(audioSource, carry.subarray(0, TTS_FRAME_BYTES));
          carry = carry.subarray(TTS_FRAME_BYTES);
        }
      }
      if (!state.interrupted && carry.length > 0) {
        await this.captureFrame(audioSource, carry);
      }
      if (!state.interrupted) {
        await this.waitForPlayout(audioSource);
      }
    } finally {
      if (state.interrupted) state.lastReplyInterrupted = true;
      state.speaking = false;
      // A nod that landed as she finished a question was really the answer.
      const nod = state.deferredAck;
      state.deferredAck = '';
      if (nod && !state.interrupted && text.trim().endsWith('?')) state.replayAck(nod);
    }
  }

  private async waitForPlayout(audioSource: AudioSource): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PLAYOUT_WAIT_TIMEOUT_MS);
    });
    try {
      await Promise.race([audioSource.waitForPlayout(), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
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
