import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { resolveAiProviders, type AiKeys, type AiProviderName, type AiRuntime } from '../voice-agent/ai-provider';
import { AiKey } from './ai-key.entity';
import { AiSetting } from './ai-setting.entity';
import { verifyProviderKey, type VerifyResult } from './provider-check';

export const PROVIDER_NAMES: AiProviderName[] = ['sarvam', 'gnani', 'elevenlabs', 'elevenlabs_agent'];

const ENV_KEY: Record<AiProviderName, string> = {
  sarvam: 'SARVAM_API_KEY',
  gnani: 'GNANI_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
  elevenlabs_agent: 'ELEVENLABS_API_KEY',
};

const INFO: Record<AiProviderName, { label: string; covers: string; requires: AiProviderName[] }> = {
  sarvam: { label: 'Sarvam AI', covers: 'Listening, replies and voice', requires: ['sarvam'] },
  gnani: { label: 'Gnani', covers: 'Listening, replies and voice', requires: ['gnani'] },
  elevenlabs: { label: 'ElevenLabs', covers: 'Voice only (Sarvam does the listening and replies)', requires: ['sarvam', 'elevenlabs'] },
  elevenlabs_agent: {
    label: 'ElevenLabs Agent',
    covers: 'A complete agent built in ElevenLabs: it listens, replies and speaks by itself with its own prompt and voice',
    requires: ['elevenlabs_agent'],
  },
};

@Injectable()
export class AiSettingsService {
  private readonly logger = new Logger(AiSettingsService.name);
  private readonly secret: Buffer;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(AiKey) private readonly keys: Repository<AiKey>,
    @InjectRepository(AiSetting) private readonly settings: Repository<AiSetting>,
  ) {
    // Keys at rest are encrypted with a key derived from the app's own secret.
    this.secret = createHash('sha256').update(this.config.getOrThrow<string>('JWT_SECRET')).digest();
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.secret, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
  }

  private decrypt(stored: string): string | null {
    try {
      const [iv, tag, data] = stored.split('.').map((p) => Buffer.from(p, 'base64'));
      const decipher = createDecipheriv('aes-256-gcm', this.secret, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  private serverKey(provider: AiProviderName): string {
    // An ElevenLabs agent is always the one entered on the website; the server's .env account is never used for it.
    if (provider === 'elevenlabs_agent') return '';
    return this.config.get<string>(ENV_KEY[provider]) ?? '';
  }

  private activeFor(setting: AiSetting | null): AiProviderName {
    const chosen = setting?.activeProvider as AiProviderName | null | undefined;
    if (chosen && PROVIDER_NAMES.includes(chosen)) return chosen;
    return resolveAiProviders((k) => this.config.get<string>(k)).name;
  }

  async overview(userId: string) {
    const [saved, setting] = await Promise.all([this.keys.find({ where: { userId } }), this.settings.findOne({ where: { userId } })]);
    const hasKey = (p: AiProviderName) => saved.some((k) => k.provider === p) || Boolean(this.serverKey(p));

    return {
      active: this.activeFor(setting),
      providers: PROVIDER_NAMES.map((provider) => {
        const own = saved.find((k) => k.provider === provider);
        const missing = INFO[provider].requires.filter((r) => !hasKey(r)).map((r) => INFO[r].label);
        return {
          provider,
          label: INFO[provider].label,
          covers: INFO[provider].covers,
          connected: Boolean(own) || Boolean(this.serverKey(provider)),
          source: own ? 'saved' : this.serverKey(provider) ? 'server' : null,
          keyHint: own?.keyHint ?? null,
          needsAgentId: provider === 'elevenlabs_agent',
          agentId: provider === 'elevenlabs_agent' ? (own?.extra ?? null) : null,
          verifiedAt: own?.verifiedAt ?? null,
          usable: missing.length === 0,
          missing,
        };
      }),
    };
  }

  verify(provider: AiProviderName, apiKey: string, extra?: string): Promise<VerifyResult> {
    return verifyProviderKey(provider, apiKey.trim(), extra?.trim());
  }

  /** Tests the key with a real request, and only saves it if that works. */
  async connect(userId: string, provider: AiProviderName, apiKey: string, makeActive: boolean, extra?: string) {
    const key = apiKey.trim();
    const agentId = provider === 'elevenlabs_agent' ? (extra ?? '').trim() : '';
    const result = await verifyProviderKey(provider, key, agentId);
    if (!result.ok) throw new BadRequestException(result.message);

    const existing = await this.keys.findOne({ where: { userId, provider } });
    const row = existing ?? this.keys.create({ userId, provider });
    row.encryptedKey = this.encrypt(key);
    row.keyHint = `…${key.slice(-4)}`;
    row.extra = agentId || null;
    row.verifiedAt = new Date();
    await this.keys.save(row);
    this.logger.log(`User ${userId} connected ${provider}`);

    if (makeActive) await this.setActive(userId, provider);
    return { message: result.message, ...(await this.overview(userId)) };
  }

  async setActive(userId: string, provider: AiProviderName) {
    const overview = await this.overview(userId);
    const target = overview.providers.find((p) => p.provider === provider);
    if (!target?.usable) {
      throw new BadRequestException(`Connect ${target?.missing.join(' and ')} first, then use ${INFO[provider].label} for calls.`);
    }
    const row = (await this.settings.findOne({ where: { userId } })) ?? this.settings.create({ userId });
    row.activeProvider = provider;
    await this.settings.save(row);
    return this.overview(userId);
  }

  async disconnect(userId: string, provider: AiProviderName) {
    await this.keys.delete({ userId, provider });
    // If the AI in use just lost its key and has no server fallback, go back to the default.
    const overview = await this.overview(userId);
    const active = overview.providers.find((p) => p.provider === overview.active);
    if (!active?.usable) {
      await this.settings.delete({ userId });
    }
    return this.overview(userId);
  }

  /** What a call dispatched for this user should run on: the AI they picked and their saved keys. */
  async runtimeFor(userId: string): Promise<AiRuntime> {
    const [saved, setting] = await Promise.all([this.keys.find({ where: { userId } }), this.settings.findOne({ where: { userId } })]);
    const active = this.activeFor(setting);
    const keys: AiKeys = {};
    for (const row of saved) {
      const plain = this.decrypt(row.encryptedKey);
      if (!plain) {
        this.logger.warn(`Could not decrypt the saved ${row.provider} key for user ${userId}; using the server key`);
        continue;
      }
      if (row.provider === 'elevenlabs_agent') {
        keys.elevenlabsAgent = plain;
        keys.elevenlabsAgentId = row.extra ?? undefined;
      } else if (row.provider === 'sarvam' || row.provider === 'gnani' || row.provider === 'elevenlabs') {
        keys[row.provider] = plain;
      }
    }
    const providers = resolveAiProviders((k) => (k === 'AI_PROVIDER' ? active : this.config.get<string>(k)));
    return { providers, keys };
  }
}
