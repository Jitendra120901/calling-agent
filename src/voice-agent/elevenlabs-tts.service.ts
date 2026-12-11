import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// Flash v2.5 is ElevenLabs' low-latency model and supports Hindi plus mixed
// Hindi/English in one sentence without the script-switch stalls Gnani had.
const DEFAULT_MODEL = 'eleven_flash_v2_5';
// "Bella", a built-in voice that works on every plan. Set ELEVENLABS_VOICE_ID to use a
// custom/library voice (those need a paid ElevenLabs plan to be used over the API).
const DEFAULT_VOICE_ID = 'hpp4J3VqNfWAUOO0d1Us';

/**
 * One text-to-speech "session" for the duration of a call. Same shape as
 * GnaniTtsSession (synthesize() yields raw 16-bit mono 16kHz PCM) so the
 * conversation loop doesn't care which provider is behind it. Each utterance
 * is a streamed HTTP request, so unlike Gnani there is no one-at-a-time
 * socket to manage.
 */
export class ElevenLabsTtsSession {
  private readonly logger = new Logger(ElevenLabsTtsSession.name);

  constructor(
    private readonly apiKey: string,
    private readonly voiceId: string,
    private readonly modelId: string,
  ) {}

  async *synthesize(text: string, languageCode: string): AsyncGenerator<Buffer> {
    const url =
      `https://api.elevenlabs.io/v1/text-to-speech/${this.voiceId}/stream` + `?output_format=pcm_16000`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'xi-api-key': this.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        model_id: this.modelId,
        language_code: languageCode.split('-')[0],
        voice_settings: { stability: 0.5, similarity_boost: 0.8, style: 0.0, use_speaker_boost: true, speed: 1.05 },
      }),
    });

    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => '');
      this.logger.error(`ElevenLabs TTS failed (${response.status}): ${detail.slice(0, 300)}`);
      throw new Error(`ElevenLabs TTS failed with status ${response.status}`);
    }

    // PCM samples are 2 bytes; a network chunk can end mid-sample, so carry the
    // odd byte into the next chunk instead of emitting a torn sample.
    let leftover: Buffer | null = null;
    for await (const raw of response.body as unknown as AsyncIterable<Uint8Array>) {
      let chunk = Buffer.from(raw);
      if (leftover) {
        chunk = Buffer.concat([leftover, chunk]);
        leftover = null;
      }
      if (chunk.length % 2 !== 0) {
        leftover = chunk.subarray(chunk.length - 1);
        chunk = chunk.subarray(0, chunk.length - 1);
      }
      if (chunk.length > 0) yield chunk;
    }
  }

  close(): void {
    // Nothing to release: every utterance is its own HTTP request.
  }
}

@Injectable()
export class ElevenLabsTtsService {
  private readonly apiKey: string;
  private readonly voiceId: string;
  private readonly modelId: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('ELEVENLABS_API_KEY') ?? '';
    this.voiceId = this.config.get<string>('ELEVENLABS_VOICE_ID') ?? DEFAULT_VOICE_ID;
    this.modelId = this.config.get<string>('ELEVENLABS_TTS_MODEL') ?? DEFAULT_MODEL;
  }

  async startSession(apiKey?: string): Promise<ElevenLabsTtsSession> {
    return new ElevenLabsTtsSession(apiKey || this.apiKey, this.voiceId, this.modelId);
  }
}
