import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PRIYA_SYSTEM_PROMPT } from './priya-prompt';

// The whole history is re-billed on every turn, so an unbounded one makes long
// calls cost quadratically more tokens. ~8 exchanges is plenty of context.
const MAX_HISTORY_MESSAGES = 16;

const CHAT_COMPLETIONS_URL = 'https://api.vachana.ai/v1/chat/completions';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const ASKS_FOR_ENGLISH = /(speak|talk|reply|answer|baat|bol).{0,25}english|english\s+(me|mein|main)\s+(baat|bol|bat)|only\s+(know|understand|speak)\s+english|english\s+only|in english please/i;
const ASKS_FOR_HINDI = /(speak|talk|reply|answer|baat|bol).{0,25}hindi|hindi\s+(me|mein|main)\s+(baat|bol|bat)/i;

// Whether the caller has explicitly asked for English-only. The latest
// explicit request wins, so they can switch back to Hindi too.
function englishOnlyRequested(history: ChatMessage[]): boolean {
  let englishOnly = false;
  for (const m of history) {
    if (m.role !== 'user') continue;
    if (ASKS_FOR_ENGLISH.test(m.content)) englishOnly = true;
    else if (ASKS_FOR_HINDI.test(m.content)) englishOnly = false;
  }
  return englishOnly;
}

// Voice replies must stay short; if the model rambles anyway, keep the first
// sentence and the closing one (usually the question) rather than a monologue.
function trimToSpeakableLength(reply: string): string {
  const sentences = reply.split(/(?<=[।.?!])\s+/).filter(Boolean);
  if (sentences.length <= 3) return reply;
  return `${sentences[0]} ${sentences[sentences.length - 1]}`;
}

@Injectable()
export class GnaniLlmService {
  private readonly logger = new Logger(GnaniLlmService.name);
  private readonly apiKey: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.getOrThrow<string>('GNANI_API_KEY');
  }

  createConversation(contactName?: string | null): ChatMessage[] {
    const name = contactName?.trim();
    const NL = String.fromCharCode(10);
    const header = NL + NL + '## The person you are calling' + NL + NL;
    const context = name
      ? header + `The contact's name is ${name}. Your first line, already spoken, asked whether you are speaking with ${name} ji.`
      : header + "You do not know the contact's name; do not ask for it up front and do not invent one.";
    return [{ role: 'system', content: PRIYA_SYSTEM_PROMPT + context }];
  }

  async reply(history: ChatMessage[]): Promise<string> {
    // Re-state the language/length rules right next to the latest caller
    // message (on a copy, never stored in history): over a long call the model
    // drifts into mirroring the caller's language and giving long answers.
    const reminder = englishOnlyRequested(history)
      ? 'Caller wants English only: simple spoken English, max two short sentences.'
      : 'Hinglish (Devanagari + English words) even if caller used English; max two short sentences, one question.';
    const [system, ...rest] = history;
    const messages = [system, ...rest.slice(-MAX_HISTORY_MESSAGES)].map((m) => ({ ...m }));
    const last = messages[messages.length - 1];
    if (last?.role === 'user') {
      last.content = last.content + ' [' + reminder + ']';
    }

    const response = await fetch(CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key-ID': this.apiKey },
      body: JSON.stringify({
        model: 'evon-v3.5',
        messages,
        temperature: 0.6,
        max_tokens: 140,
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
    return trimToSpeakableLength(content.trim());
  }
}
