import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveAiProviders, type AiRuntime } from './ai-provider';
import { PRIYA_SYSTEM_PROMPT } from './priya-prompt';

// English words the model sometimes leaves in Latin letters inside a Hindi
// sentence. The voice stalls ~300-600ms at each script switch, so these are
// rewritten in Devanagari as a safety net (the prompt asks for it too).
const DEVANAGARI_WORDS: Record<string, string> = {
  sneha: 'स्नेहा', specigo: 'स्पेसिगो', lims: 'एल आई एम एस', nabl: 'एन ए बी एल',
  software: 'सॉफ्टवेयर', softwares: 'सॉफ्टवेयर', lab: 'लैब', labs: 'लैब्स', laboratory: 'लैबोरेटरी',
  report: 'रिपोर्ट', reports: 'रिपोर्ट्स', demo: 'डेमो', excel: 'एक्सेल', whatsapp: 'व्हाट्सएप',
  email: 'ईमेल', mail: 'मेल', use: 'यूज़', using: 'यूज़िंग', system: 'सिस्टम', data: 'डेटा',
  cloud: 'क्लाउड', online: 'ऑनलाइन', digital: 'डिजिटल', call: 'कॉल', number: 'नंबर', phone: 'फ़ोन',
  price: 'प्राइस', module: 'मॉड्यूल', modules: 'मॉड्यूल्स', feature: 'फीचर', features: 'फीचर्स',
  team: 'टीम', sample: 'सैंपल', samples: 'सैंपल्स', test: 'टेस्ट', tests: 'टेस्ट्स',
  registration: 'रजिस्ट्रेशन', ok: 'ओके', okay: 'ओके', thank: 'थैंक', thanks: 'थैंक्स', sorry: 'सॉरी',
  hello: 'हेलो', hi: 'हाय', free: 'फ्री', rupees: 'रुपीज़', rupee: 'रुपी', month: 'मंथ', per: 'पर',
  ji: 'जी', haan: 'हाँ', aap: 'आप', main: 'मैं',
  zero: 'ज़ीरो', one: 'वन', two: 'टू', three: 'थ्री', four: 'फोर', five: 'फाइव', six: 'सिक्स',
  seven: 'सेवन', eight: 'एट', nine: 'नाइन',
};

const ALTERNATIVES = ['ठीक है।', 'ओके।', 'अच्छा।', 'सही।'];
// "समझ गई / समझ आया / जी बिल्कुल" anywhere in a reply.
const STOCK_PHRASE = /(?:जी[,\s]*)?(?:मैं\s*)?(?:बिल्कुल\s*)?(?:समझ\s*(?:गई|गयी|आ\s*गया|आया|रही\s*हूँ)|जी[,\s]*बिल्कुल)(?:\s*हूँ)?[,\s]*(?:[।.!]\s*)?/g;

function stripFiller(reply: string, turn: number): string {
  let leading = true;
  const out = reply
    .replace(STOCK_PHRASE, (match, offset: number) => {
      const atStart = leading && reply.slice(0, offset).trim() === '';
      leading = false;
      // A bare stock opener becomes a varied casual one; a mid-sentence use is just dropped.
      return atStart ? ALTERNATIVES[turn % ALTERNATIVES.length] + ' ' : '';
    })
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,\s।.]+/, '')
    .trim();
  return out.length >= 6 ? out : reply;
}

// The model doesn't reliably keep the discovery questions in order, so the next
// step is chosen here from how many agent turns have happened and stated
// explicitly on each turn. Steps are one question each, never skipped.
const STEPS_WITH_NAME = [
  'Introduce yourself briefly (you are Sneha from SpeciGo Lab) and ask if they have two minutes. Nothing else.',
  'Ask only: "आपका कोई डायग्नोस्टिक लैब से रिलेटेड काम है क्या?" Do not mention software.',
  'Ask only: "अच्छा, आप उसे मैनेज कैसे करते हैं?" Do not mention software.',
  'Ask softly: "वैसे, बता सकते हैं क्या कि लैब मैनेज करने के लिए आप कोई सॉफ्टवेयर यूज़ करते हैं?"',
];
function nextStepHint(history: ChatMessage[]): string {
  const hasName = history[0]?.content.includes("The contact's name is");
  const agentTurns = history.filter((m) => m.role === 'assistant').length;
  const idx = hasName ? agentTurns - 1 : agentTurns;
  const steps = hasName ? STEPS_WITH_NAME : STEPS_WITH_NAME.slice(1);
  if (idx < 0 || idx >= steps.length) return '';
  return ' Your next message, unless the caller said it is the wrong person, they are busy, not interested, or asked a question (handle that first): ' + steps[idx];
}

// The first four exchanges are spoken verbatim, with no model call: the model
// kept skipping ahead to "which software do you use?", and scripted lines are
// instant and free. Anything unusual (a question, a refusal, "busy", wrong
// person, a long answer) falls through to the model.
const SCRIPTED_LINES = [
  'मैं स्नेहा, स्पेसिगो लैब से बोल रही हूँ। क्या मैं आपसे दो मिनट बात कर सकती हूँ आपके लैब के बारे में?',
  'आपका कोई डायग्नोस्टिक लैब से रिलेटेड काम है क्या?',
  'अच्छा, आप उसे मैनेज कैसे करते हैं?',
  'वैसे, बता सकते हैं क्या कि लैब मैनेज करने के लिए आप कोई सॉफ्टवेयर यूज़ करते हैं?',
];
const NOT_A_SIMPLE_ANSWER = /\?|नहीं|नही|\bno\b|\bnot\b|\bnahi\b|बिज़ी|बिजी|busy|बाद में|later|गलत|ग़लत|wrong|कौन|क्यों|kyun|kaun|क्या|kya|price|कीमत|किसने|कहाँ/i;

// Appended to an agent line the caller talked over (see VoiceAgentService.handleTurn).
const INTERRUPT_MARKER = / \[customer interrupted here\]$/;

// A clear refusal ends the call politely instead of being pitched at again.
const NOT_INTERESTED =
  /interest\s*नहीं|इंटरेस्ट\s*नहीं|not\s+interested|no\s+interest|don'?t\s+call|do\s+not\s+call|कॉल\s*मत|फोन\s*मत|फ़ोन\s*मत|मत\s*करिए|मत\s*करो|नहीं\s*चाहिए/i;
const NOT_INTERESTED_REPLY = 'ठीक है, कोई बात नहीं। आपका समय देने के लिए धन्यवाद, आपका दिन शुभ रहे। [[END]]';

function scriptedReply(history: ChatMessage[]): string | null {
  const last = history[history.length - 1];
  if (last?.role !== 'user') return null;
  const text = last.content.trim();
  if (NOT_A_SIMPLE_ANSWER.test(text)) return null;

  const hasName = history[0]?.content.includes("The contact's name is");
  const steps = hasName ? SCRIPTED_LINES : SCRIPTED_LINES.slice(1);
  const agentMessages = history.filter((m) => m.role === 'assistant');
  const idx = agentMessages.length - 1; // the opening line is always the first agent message
  // Only while the call has followed the script so far (opening, then each
  // scripted line in order); after any model-written reply, the model owns it.
  // An interrupted line gets a marker appended for the model; ignore it when matching.
  const onScript = agentMessages
    .slice(1)
    .every((m, i) => m.content.replace(INTERRUPT_MARKER, '') === steps[i]);
  if (!onScript || idx < 0 || idx >= steps.length) return null;

  // The answer to "how do you manage it?" can be long; the others are short.
  const wordLimit = idx === steps.length - 1 ? 60 : 8;
  if (text.split(/\s+/).length > wordLimit) return null;
  return steps[idx];
}

function toDevanagari(reply: string): string {
  // Only touch sentences that are already Hindi; pure-English replies stay as is.
  if (!/[ऀ-ॿ]/.test(reply)) return reply;
  return reply.replace(/[A-Za-z]+/g, (w) => DEVANAGARI_WORDS[w.toLowerCase()] ?? w);
}

// The whole history is re-billed on every turn, so an unbounded one makes long
// calls cost quadratically more tokens. ~8 exchanges is plenty of context.
const MAX_HISTORY_MESSAGES = 16;

const SARVAM_CHAT_URL = 'https://api.sarvam.ai/v2/chat/completions';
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
    this.apiKey = this.config.get<string>('GNANI_API_KEY') ?? '';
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

  async reply(history: ChatMessage[], runtime?: AiRuntime): Promise<string> {
    const lastUser = history[history.length - 1];
    if (lastUser?.role === 'user' && !englishOnlyRequested(history) && NOT_INTERESTED.test(lastUser.content)) {
      return NOT_INTERESTED_REPLY;
    }
    if (!englishOnlyRequested(history)) {
      const scripted = scriptedReply(history);
      if (scripted) return scripted;
    }

    // Re-state the language/length rules right next to the latest caller
    // message (on a copy, never stored in history): over a long call the model
    // drifts into mirroring the caller's language and giving long answers.
    const reminder = englishOnlyRequested(history)
      ? 'Caller wants English only: simple spoken English, max two short sentences.'
      : 'Never say समझ गई or जी बिल्कुल. Reply in Hindi-English mix written ENTIRELY in Devanagari (e.g. "ठीक है। आप अभी कौन सा सॉफ्टवेयर यूज़ करते हैं?"), never pure English, even if the caller spoke English. Max two short sentences, one question.';
    const [system, ...rest] = history;
    const messages = [system, ...rest.slice(-MAX_HISTORY_MESSAGES)].map((m) => ({ ...m }));
    const last = messages[messages.length - 1];
    if (last?.role === 'user') {
      last.content = last.content + ' [' + reminder + nextStepHint(history) + ']';
    }

    const llmProvider = runtime?.providers.llm ?? resolveAiProviders((k) => this.config.get<string>(k)).llm;
    const useSarvam = llmProvider === 'sarvam';
    const sarvamKey = runtime?.keys.sarvam || this.config.get<string>('SARVAM_API_KEY') || '';
    const gnaniKey = runtime?.keys.gnani || this.apiKey;
    const response = await fetch(useSarvam ? SARVAM_CHAT_URL : CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: useSarvam
        ? { 'Content-Type': 'application/json', 'api-subscription-key': sarvamKey }
        : { 'Content-Type': 'application/json', 'X-API-Key-ID': gnaniKey },
      body: JSON.stringify({
        model: useSarvam ? (this.config.get<string>('SARVAM_LLM_MODEL') ?? 'sarvam-105b-conversations') : 'evon-v3.5',
        messages,
        temperature: 0.6,
        max_tokens: 140,
        // Thinking tokens otherwise eat into max_tokens and can leave
        // content empty with finish_reason "length" — not wanted for a
        // live voice agent that needs a reply every turn.
        // Gnani takes 'none'; Sarvam turns thinking off with null.
        reasoning_effort: useSarvam ? null : 'none',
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
    const trimmed = stripFiller(trimToSpeakableLength(content.trim()), history.length);
    return englishOnlyRequested(history) ? trimmed : toDevanagari(trimmed);
  }
}
