import type { AiProviderName } from '../voice-agent/ai-provider';

export interface VerifyResult {
  ok: boolean;
  message: string;
}

const TIMEOUT_MS = 15_000;

async function readError(res: Response): Promise<{ message: string; code: string }> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text);
    return {
      message: String(body?.error?.message ?? body?.detail?.message ?? body?.message ?? text).slice(0, 200),
      code: String(body?.error?.code ?? body?.code ?? body?.detail?.status ?? body?.detail?.code ?? ''),
    };
  } catch {
    return { message: text.slice(0, 200), code: '' };
  }
}

/**
 * Makes one tiny real request with the given key to prove it works. Only the
 * providers' own fixed API addresses are ever called, never a user-supplied
 * URL, and the key is never echoed back in a message.
 */
export async function verifyProviderKey(provider: AiProviderName, apiKey: string): Promise<VerifyResult> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    if (provider === 'sarvam') {
      const res = await fetch('https://api.sarvam.ai/v2/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey },
        body: JSON.stringify({
          model: 'sarvam-105b-conversations',
          messages: [{ role: 'user', content: 'Say hi' }],
          max_tokens: 5,
        }),
        signal,
      });
      if (res.ok) return { ok: true, message: 'Connected. Sarvam answered a test message.' };
      if (res.status === 401 || res.status === 403) return { ok: false, message: 'Sarvam rejected this API key. Check it and try again.' };
      if (res.status === 429) return { ok: true, message: 'Key accepted, but Sarvam is rate-limiting right now. It will work again shortly.' };
      return { ok: false, message: `Sarvam returned an error (${res.status}): ${(await readError(res)).message}` };
    }

    if (provider === 'gnani') {
      const res = await fetch('https://api.vachana.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key-ID': apiKey },
        body: JSON.stringify({
          model: 'evon-v3.5',
          messages: [{ role: 'user', content: 'Say hi' }],
          max_tokens: 5,
          reasoning_effort: 'none',
        }),
        signal,
      });
      if (res.ok) return { ok: true, message: 'Connected. Gnani answered a test message.' };
      const err = await readError(res);
      if (res.status === 429 && /quota/i.test(err.code + err.message)) {
        return { ok: true, message: "Key is valid, but Gnani's daily token limit is used up for today, so replies will fail until it resets." };
      }
      if (res.status === 401 || res.status === 403) return { ok: false, message: 'Gnani rejected this API key. Check it and try again.' };
      return { ok: false, message: `Gnani returned an error (${res.status}): ${err.message}` };
    }

    // ElevenLabs: synthesize two characters with a built-in voice, which also proves
    // the key has text-to-speech permission.
    const res = await fetch('https://api.elevenlabs.io/v1/text-to-speech/hpp4J3VqNfWAUOO0d1Us/stream?output_format=pcm_16000', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hi', model_id: 'eleven_flash_v2_5' }),
      signal,
    });
    if (res.ok) {
      await res.arrayBuffer().catch(() => undefined);
      return { ok: true, message: 'Connected. ElevenLabs generated a test voice.' };
    }
    const err = await readError(res);
    if (/quota/i.test(err.code + err.message)) {
      return { ok: true, message: 'Key is valid, but this ElevenLabs account has no characters left. Calls will use a backup voice until you top up.' };
    }
    if (/missing_permissions|permission/i.test(err.code + err.message)) {
      return { ok: false, message: 'This ElevenLabs key does not have text-to-speech permission. Create a key that allows it.' };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, message: 'ElevenLabs rejected this API key. Check it and try again.' };
    return { ok: false, message: `ElevenLabs returned an error (${res.status}): ${err.message}` };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return { ok: false, message: timedOut ? 'The provider did not answer in time. Try again.' : 'Could not reach the provider. Check the connection and try again.' };
  }
}
