/**
 * Which AI runs the calls. Change it in ONE place: set AI_PROVIDER in .env
 * (or edit DEFAULT_AI_PROVIDER below) and restart the app.
 *
 *   sarvam      - Sarvam for listening, replying and the voice (ElevenLabs voice as backup)
 *   gnani       - Gnani for listening, replying and the voice
 *   elevenlabs  - ElevenLabs for the voice; Sarvam for listening and replying
 *                 (ElevenLabs has no speech recognition or chat model here)
 *   elevenlabs_agent - the whole conversation runs inside an ElevenLabs agent
 *                 (API key + agent ID); the three parts below do not apply
 *
 * STT_PROVIDER / LLM_PROVIDER / TTS_PROVIDER can still override one part
 * individually, but leave them unset for a clean switch.
 */
export type AiProviderName = 'sarvam' | 'gnani' | 'elevenlabs' | 'elevenlabs_agent';
export type SttProvider = 'sarvam' | 'gnani';
export type LlmProvider = 'sarvam' | 'gnani';
export type TtsProvider = 'sarvam' | 'gnani' | 'elevenlabs';

export interface AiProviders {
  name: AiProviderName;
  stt: SttProvider;
  llm: LlmProvider;
  tts: TtsProvider;
}

export const DEFAULT_AI_PROVIDER: AiProviderName = 'sarvam';

const PRESETS: Record<AiProviderName, Omit<AiProviders, 'name'>> = {
  sarvam: { stt: 'sarvam', llm: 'sarvam', tts: 'sarvam' },
  gnani: { stt: 'gnani', llm: 'gnani', tts: 'gnani' },
  elevenlabs: { stt: 'sarvam', llm: 'sarvam', tts: 'elevenlabs' },
  // Unused: an ElevenLabs agent does its own listening, replying and speaking.
  elevenlabs_agent: { stt: 'sarvam', llm: 'sarvam', tts: 'elevenlabs' },
};

export function resolveAiProviders(get: (key: string) => string | undefined): AiProviders {
  const requested = (get('AI_PROVIDER') ?? '').trim().toLowerCase();
  const name: AiProviderName = requested in PRESETS ? (requested as AiProviderName) : DEFAULT_AI_PROVIDER;
  const preset = PRESETS[name];

  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const value = (get(key) ?? '').trim().toLowerCase();
    return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
  };

  return {
    name,
    stt: pick('STT_PROVIDER', ['sarvam', 'gnani'], preset.stt),
    llm: pick('LLM_PROVIDER', ['sarvam', 'gnani'], preset.llm),
    tts: pick('TTS_PROVIDER', ['sarvam', 'gnani', 'elevenlabs'], preset.tts),
  };
}

/** API keys saved from the website for one user; they take priority over the server's .env keys. */
export interface AiKeys {
  sarvam?: string;
  gnani?: string;
  elevenlabs?: string;
  elevenlabsAgent?: string;
  elevenlabsAgentId?: string;
}

/** Everything a call needs to know about the AI it runs on. */
export interface AiRuntime {
  providers: AiProviders;
  keys: AiKeys;
}
