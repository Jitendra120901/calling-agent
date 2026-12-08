import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PRIYA_SYSTEM_PROMPT } from './priya-prompt';

const CHAT_COMPLETIONS_URL = 'https://api.vachana.ai/v1/chat/completions';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

@Injectable()
export class GnaniLlmService {
  private readonly logger = new Logger(GnaniLlmService.name);
  private readonly apiKey: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.getOrThrow<string>('GNANI_API_KEY');
  }

  createConversation(): ChatMessage[] {
    return [{ role: 'system', content: PRIYA_SYSTEM_PROMPT }];
  }

  async reply(history: ChatMessage[]): Promise<string> {
    const response = await fetch(CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key-ID': this.apiKey },
      body: JSON.stringify({
        model: 'evon-v3.5',
        messages: history,
        temperature: 0.6,
        max_tokens: 300,
        // Thinking tokens otherwise eat into max_tokens and can leave
        // content empty with finish_reason "length" — not wanted for a
        // live voice agent that needs a reply every turn.
        reasoning_effort: 'none',
      }),
    });

    const body = await response.json();
    if (!response.ok) {
      const message = body?.error?.message ?? body?.detail?.message ?? `Gnani LLM returned ${response.status}`;
      this.logger.error(`Gnani LLM error: ${message}`);
      throw new InternalServerErrorException(message);
    }

    const content = body.choices?.[0]?.message?.content;
    if (!content) {
      throw new InternalServerErrorException('Gnani LLM returned no content (check finish_reason/max_tokens)');
    }
    return content;
  }
}
