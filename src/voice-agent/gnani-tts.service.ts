import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import WebSocket from 'ws';

const TTS_URL = 'wss://api.vachana.ai/api/v1/tts';
// Speaking-rate multiplier. 1.2 is the API maximum (1.25+ is rejected); about 10-20% faster than default.
const TTS_SPEED = 1.2;

/**
 * One realtime TTS session for the duration of a call. Gnani's protocol is
 * strictly sequential on a single socket (send one request, drain its audio
 * until `complete`, only then send the next) — this class enforces that so
 * callers can just call `synthesize()` per turn without juggling the socket.
 */
export class GnaniTtsSession {
  private readonly logger = new Logger(GnaniTtsSession.name);
  private ws: WebSocket | null = null;
  private busy = false;

  constructor(
    private readonly apiKey: string,
    private readonly voice: string,
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(TTS_URL, { headers: { 'X-API-Key-ID': this.apiKey } });
      this.ws.once('open', () => resolve());
      this.ws.once('error', (err) => reject(err));
      this.ws.on('close', () => {
        this.ws = null;
      });
    });
  }

  /**
   * Synthesizes one utterance, yielding raw 16-bit mono PCM chunks (16kHz)
   * as they arrive. Must not be called again until the previous call's
   * generator has fully drained (Gnani only accepts one request at a time
   * per socket).
   */
  async *synthesize(text: string, languageCode: string): AsyncGenerator<Buffer> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('GnaniTtsSession is not connected');
    }
    if (this.busy) {
      throw new Error('GnaniTtsSession: synthesize() called while a previous request is still in flight');
    }
    this.busy = true;
    const ws = this.ws;

    const queue: Buffer[] = [];
    let done = false;
    let failure: Error | null = null;
    let wake: (() => void) | null = null;

    const onMessage = (data: WebSocket.RawData) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'audio') {
        queue.push(Buffer.from(msg.data.audio, 'base64'));
        wake?.();
      } else if (msg.type === 'complete') {
        done = true;
        wake?.();
      } else if (msg.type === 'error') {
        failure = new Error(msg.message);
        done = true;
        wake?.();
      }
    };
    ws.on('message', onMessage);

    try {
      ws.send(
        JSON.stringify({
          text,
          voice: this.voice,
          model: 'timbre-v3.0',
          speed: TTS_SPEED,
          language: languageCode,
          audio_config: { sample_rate: 16000, container: 'raw' },
        }),
      );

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
      this.busy = false;
    }
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }
}

@Injectable()
export class GnaniTtsService {
  private readonly apiKey: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('GNANI_API_KEY') ?? '';
  }

  async startSession(voice: string, apiKey?: string): Promise<GnaniTtsSession> {
    const session = new GnaniTtsSession(apiKey || this.apiKey, voice);
    await session.connect();
    return session;
  }
}
