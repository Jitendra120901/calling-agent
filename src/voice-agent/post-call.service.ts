import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LeadsService } from '../leads/leads.service';
import type { TranscriptTurn } from './voice-agent.service';

export interface CallOutcome {
  wantsDemo: boolean;
  customerName: string;
  labName: string;
  area: string;
  currentSoftware: string;
  customerEmail: string;
  callbackPhone: string;
  callTopic: string;
  callbackTime: string;
  summary: string;
}

const EXTRACTION_PROMPT = `You read the transcript of a sales phone call (agent "agent" = Neha from SpeciGo, a lab management software; "user" = the lab owner) and return ONLY a JSON object, no other text, with exactly these keys:
{"wants_demo": boolean, "customer_name": string, "lab_name": string, "area": string, "current_software": string, "customer_email": string, "callback_phone": string, "call_topic": string, "preferred_callback_time": string, "summary": string}
Rules:
- wants_demo is true if the user agreed to a demo, asked for a callback, or agreed that the sales team may contact/call them (a callback request counts, even if the word "demo" was never said). Polite nods, "haan" to unrelated questions, or silence are NOT agreement.
- Use only what the USER said. Never invent a value; use "" when not stated.
- customer_email: spoken emails are written as the user said them, e.g. "jack seven zero four at gmail dot com" -> "jack704@gmail.com". Return "" if it is incomplete or unclear.
- callback_phone: digits only if the user gave a different number to call back, else "".
- current_software: what they use today to run the lab (e.g. "paper and Excel", "LabSmart", "none").
- preferred_callback_time: when the user said the sales team may call (for example "tomorrow after 4 pm"), in English, else "".
- call_topic: 3-6 words in English. summary: 1-2 plain English sentences about the call and its outcome.`;

/**
 * Turns a finished call's transcript into structured lead data and tells the
 * sales team on Slack when someone asked for a demo.
 */
@Injectable()
export class PostCallService {
  private readonly logger = new Logger(PostCallService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly leads: LeadsService,
  ) {}

  async analyze(transcript: TranscriptTurn[], sarvamKey?: string): Promise<CallOutcome | null> {
    const apiKey = sarvamKey || this.config.get<string>('SARVAM_API_KEY');
    if (!apiKey || transcript.length < 3) return null;

    const text = transcript.map((t) => `${t.role}: ${t.message}`).join('\n');
    try {
      const response = await fetch('https://api.sarvam.ai/v2/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey },
        body: JSON.stringify({
          model: 'sarvam-105b',
          thinking: false,
          temperature: 0,
          max_tokens: 500,
          messages: [
            { role: 'system', content: EXTRACTION_PROMPT },
            { role: 'user', content: text },
          ],
        }),
      });
      const body: any = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? `HTTP ${response.status}`);

      const raw: string = body.choices?.[0]?.message?.content ?? '';
      const json = raw.match(/\{[\s\S]*\}/)?.[0];
      if (!json) throw new Error('no JSON in model output');
      const o = JSON.parse(json);
      const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
      return {
        wantsDemo: o.wants_demo === true,
        customerName: str(o.customer_name),
        labName: str(o.lab_name),
        area: str(o.area),
        currentSoftware: str(o.current_software),
        customerEmail: str(o.customer_email),
        callbackPhone: str(o.callback_phone).replace(/\D/g, ''),
        callTopic: str(o.call_topic),
        callbackTime: str(o.preferred_callback_time),
        summary: str(o.summary),
      };
    } catch (error) {
      this.logger.error(`Call analysis failed: ${error instanceof Error ? error.message : error}`);
      return null;
    }
  }

  /**
   * Posts a demo request to SpeciGo's contact-us API (which notifies the sales
   * team). Only the number being called, a name and a lab name are sent; the
   * name/lab come from the conversation when the caller mentioned them, else
   * from the contact record / "Not provided". Throws if the API rejects it.
   */
  async sendDemoLead(
    call: { id: string; phoneNumber: string; contactName?: string | null },
    transcript: TranscriptTurn[],
    knownOutcome?: CallOutcome | null,
    sarvamKey?: string,
  ): Promise<CallOutcome | null> {
    const outcome = knownOutcome ?? (await this.analyze(transcript, sarvamKey));
    const digits = (outcome?.callbackPhone || call.phoneNumber).replace(/\D/g, '');
    const phone = digits.length > 10 ? digits.slice(-10) : digits;

    const link = this.config.get<string>('PUBLIC_APP_URL');
    const message = [
      'Lead generated via SpeciGo AI outbound sales call: the customer agreed to a demo during the call.',
      outcome?.currentSoftware ? `Currently using: ${outcome.currentSoftware}` : null,
      outcome?.callbackTime ? `Preferred callback time: ${outcome.callbackTime}` : null,
      outcome?.area ? `Area: ${outcome.area}` : null,
      outcome?.summary ? `Call summary: ${outcome.summary}` : null,
      link ? `Conversation: ${link}/calls.html` : null,
    ]
      .filter(Boolean)
      .join('\n');

    await this.leads.submitDemoRequest({
      name: outcome?.customerName || call.contactName || 'Unknown caller',
      phone,
      organisationName: outcome?.labName || 'Not provided',
      message,
    });
    return outcome;
  }
}
