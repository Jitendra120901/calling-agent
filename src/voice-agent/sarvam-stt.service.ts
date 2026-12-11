import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import WebSocket from 'ws';
import type { GnaniTranscript } from './gnani-stt.service';

// Sarvam wants ~100ms audio chunks (3200 bytes of 16-bit mono 16kHz) and rejects
// anything over 500ms; the call loop delivers 32ms frames, so they are batched.
const CHUNK_BYTES = 3200;

/**
 * One realtime speech-to-text session for a call, backed by Sarvam's streaming
 * API. Same surface as GnaniSttSession (sendFrame / close, transcripts through
 * the callback) so the conversation loop doesn't care which provider is used.
 * Sarvam's own voice-activity detection decides where each utterance ends.
 */
export class SarvamSttSession {
  private readonly logger = new Logger(SarvamSttSession.name);
  private ws: WebSocket | null = null;
  private pending: Buffer[] = [];
  private pendingBytes = 0;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  connect(languageCode: string, onTranscript: (t: GnaniTranscript) => void): Promise<void> {
    const params = new URLSearchParams({
      language_code: languageCode,
      model: this.model,
      mode: 'codemix', // Hindi with English words mixed in, written as spoken
      sample_rate: '16000',
      encoding: 'linear16',
      endpointing: 'vad',
      silence_duration_ms: '600',
    });
    const url = `wss://api.sarvam.ai/speech-to-text-realtime/ws?${params.toString()}`;

    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url, { headers: { 'api-subscription-key': this.apiKey } });

      this.ws.once('open', () => resolve());
      this.ws.once('error', (err) => {
        this.logger.error(`Sarvam STT connection error: ${err.message}`);
        reject(err);
      });

      this.ws.on('message', (data) => {
        let msg: any;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          return;
        }
        const kind: string = msg.event ?? msg.type ?? '';
        const text: string = (msg.text ?? msg.transcript ?? msg.data?.text ?? msg.data?.transcript ?? '').toString();

        if (kind === 'transcript.final' || kind === 'final') {
          if (text.trim()) onTranscript({ text, isFinal: true });
        } else if (kind === 'transcript.partial' || kind === 'partial') {
          if (text.trim()) onTranscript({ text, isFinal: false });
        } else if (kind === 'error' || msg.error || msg.code) {
          this.logger.warn(`Sarvam STT message: ${JSON.stringify(msg).slice(0, 300)}`);
        }
      });

      this.ws.on('close', (code, reason) => {
        this.logger.warn(`Sarvam STT socket closed: code=${code} reason=${reason.toString()}`);
        this.ws = null;
      });
    });
  }

  sendFrame(frame: Buffer): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.pending.push(frame);
    this.pendingBytes += frame.length;
    if (this.pendingBytes < CHUNK_BYTES) return;
    const chunk = Buffer.concat(this.pending);
    this.pending = [];
    this.pendingBytes = 0;
    this.ws.send(JSON.stringify({ event: 'audio_input', audio: chunk.toString('base64') }));
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }
}

@Injectable()
export class SarvamSttService {
  private readonly apiKey: string;
  private readonly model: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('SARVAM_API_KEY') ?? '';
    this.model = this.config.get<string>('SARVAM_STT_MODEL') ?? 'saaras:v4';
  }

  startSession(languageCode: string, onTranscript: (t: GnaniTranscript) => void, apiKey?: string): Promise<SarvamSttSession> {
    const session = new SarvamSttSession(apiKey || this.apiKey, this.model);
    return session.connect(languageCode, onTranscript).then(() => session);
  }
}
