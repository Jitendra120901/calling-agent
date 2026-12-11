import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import WebSocket from 'ws';

const DEFAULT_MODEL = 'bulbul:v4-flash';
// Female Hindi conversational voice, picked from the account's
// speaker list for the fewest mid-sentence gaps. Override with SARVAM_TTS_SPEAKER.
const DEFAULT_SPEAKER = 'simran_hi_conversation';

/**
 * One streaming text-to-speech connection for a call, backed by Sarvam's
 * Bulbul. Same shape as the other voice sessions: synthesize() yields raw
 * 16-bit mono 16kHz PCM per utterance. Utterances run one at a time on the
 * socket, which the call loop already guarantees.
 */
export class SarvamTtsSession {
  private readonly logger = new Logger(SarvamTtsSession.name);
  private ws: WebSocket | null = null;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly speaker: string,
  ) {}

  connect(languageCode: string): Promise<void> {
    const url = `wss://api.sarvam.ai/text-to-speech/ws?model=${encodeURIComponent(this.model)}&send_completion_event=true`;
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url, { headers: { 'Api-Subscription-Key': this.apiKey } });
      this.ws.once('open', () => {
        this.ws!.send(
          JSON.stringify({
            type: 'config',
            data: {
              language_code: languageCode,
              speaker: this.speaker,
              pace: 1.05,
              speech_sample_rate: 16000,
              output_audio_codec: 'linear16',
            },
          }),
        );
        resolve();
      });
      this.ws.once('error', (err) => reject(err));
      this.ws.on('close', () => {
        this.ws = null;
      });
    });
  }

  async *synthesize(text: string, _languageCode: string): AsyncGenerator<Buffer> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Sarvam TTS socket is not connected');

    const queue: Buffer[] = [];
    let done = false;
    let failure: Error | null = null;
    let wake: (() => void) | null = null;
    let leftover: Buffer | null = null;

    const onMessage = (data: WebSocket.RawData) => {
      let msg: any;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === 'audio' && msg.data?.audio) {
        let chunk = Buffer.from(msg.data.audio, 'base64');
        if (leftover) {
          chunk = Buffer.concat([leftover, chunk]);
          leftover = null;
        }
        if (chunk.length % 2 !== 0) {
          leftover = chunk.subarray(chunk.length - 1);
          chunk = chunk.subarray(0, chunk.length - 1);
        }
        if (chunk.length) queue.push(chunk);
      } else if (msg.type === 'event' && msg.data?.event_type === 'final') {
        done = true;
      } else if (msg.type === 'error') {
        failure = new Error(msg.data?.message ?? 'Sarvam TTS error');
        this.logger.error(`Sarvam TTS error: ${JSON.stringify(msg).slice(0, 300)}`);
        done = true;
      }
      wake?.();
    };
    ws.on('message', onMessage);

    try {
      ws.send(JSON.stringify({ type: 'text', data: { text } }));
      ws.send(JSON.stringify({ type: 'flush' }));
      while (!done || queue.length > 0) {
        if (queue.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = null;
          continue;
        }
        yield queue.shift()!;
      }
      if (failure) throw failure;
    } finally {
      ws.off('message', onMessage);
    }
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }
}

@Injectable()
export class SarvamTtsService {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly speaker: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('SARVAM_API_KEY') ?? '';
    this.model = this.config.get<string>('SARVAM_TTS_MODEL') ?? DEFAULT_MODEL;
    this.speaker = this.config.get<string>('SARVAM_TTS_SPEAKER') ?? DEFAULT_SPEAKER;
  }

  async startSession(languageCode = 'hi-IN', apiKey?: string): Promise<SarvamTtsSession> {
    const session = new SarvamTtsSession(apiKey || this.apiKey, this.model, this.speaker);
    await session.connect(languageCode);
    return session;
  }
}
