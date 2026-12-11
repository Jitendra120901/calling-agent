import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import WebSocket from 'ws';

const STT_URL = 'wss://api.vachana.ai/stt/v3/stream';
const FRAME_BYTES = 1024; // 16-bit mono PCM @ 16kHz, per Gnani's realtime STT spec

export interface GnaniTranscript {
  text: string;
  isFinal: boolean;
}

/**
 * One realtime STT session for the duration of a call. Gnani's own VAD
 * decides utterance boundaries server-side (it emits one `transcript`
 * message per pause in speech), so each message here is already a complete
 * user turn — no client-side turn-taking logic needed on top of this.
 */
export class GnaniSttSession {
  private readonly logger = new Logger(GnaniSttSession.name);
  private ws: WebSocket | null = null;
  private onTranscript: ((t: GnaniTranscript) => void) | null = null;

  constructor(private readonly apiKey: string) {}

  connect(languageCode: string, onTranscript: (t: GnaniTranscript) => void): Promise<void> {
    this.onTranscript = onTranscript;
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(STT_URL, {
        headers: {
          'x-api-key-id': this.apiKey,
          model: 'prisma-v3.0',
          language_code: languageCode,
          'x-sample-rate': '16000',
        },
      });

      this.ws.on('open', () => {
        // Resolved on the server's "connected" ack below, not on socket open.
      });

      this.ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'connected') {
          resolve();
        } else if (msg.type === 'transcript') {
          this.onTranscript?.({ text: msg.text, isFinal: msg.is_final !== false });
        } else if (msg.type === 'error') {
          this.logger.warn(`Gnani STT error: ${msg.message}`);
        }
      });

      this.ws.on('error', (err) => {
        this.logger.error(`Gnani STT connection error: ${err.message}`);
        reject(err);
      });

      this.ws.on('close', (code, reason) => {
        this.logger.warn(`Gnani STT socket closed unexpectedly: code=${code} reason=${reason.toString()}`);
        this.ws = null;
      });
    });
  }

  /** Audio must be 16-bit mono PCM at 16kHz, pre-chunked to 1024-byte frames. */
  sendFrame(frame: Buffer): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      if (frame.length !== FRAME_BYTES) {
        this.logger.warn(`Expected ${FRAME_BYTES}-byte STT frame, got ${frame.length}`);
      }
      this.ws.send(frame);
    } else {
      this.logger.warn(`Dropped an audio frame — STT socket is not open (state: ${this.ws?.readyState ?? 'null'})`);
    }
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }
}

@Injectable()
export class GnaniSttService {
  private readonly apiKey: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('GNANI_API_KEY') ?? '';
  }

  startSession(languageCode: string, onTranscript: (t: GnaniTranscript) => void, apiKey?: string): Promise<GnaniSttSession> {
    const session = new GnaniSttSession(apiKey || this.apiKey);
    return session.connect(languageCode, onTranscript).then(() => session);
  }
}
