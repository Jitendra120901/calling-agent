import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
  summary: string;
}

const EXTRACTION_PROMPT = `You read the transcript of a sales phone call (agent "agent" = Sneha from SpeciGo, a lab management software; "user" = the lab owner) and return ONLY a JSON object, no other text, with exactly these keys:
{"wants_demo": boolean, "customer_name": string, "lab_name": string, "area": string, "current_software": string, "customer_email": string, "callback_phone": string, "call_topic": string, "summary": string}
Rules:
- wants_demo is true only if the user clearly agreed to a demo or asked for the team to contact them. Polite nods, "haan" to unrelated questions, or silence are NOT agreement.
- Use only what the USER said. Never invent a value; use "" when not stated.
- customer_email: spoken emails are written as the user said them, e.g. "jack seven zero four at gmail dot com" -> "jack704@gmail.com". Return "" if it is incomplete or unclear.
- callback_phone: digits only if the user gave a different number to call back, else "".
- current_software: what they use today to run the lab (e.g. "paper and Excel", "LabSmart", "none").
- call_topic: 3-6 words in English. summary: 1-2 plain English sentences about the call and its outcome.`;

/**
 * Turns a finished call's transcript into structured lead data and tells the
 * sales team on Slack when someone asked for a demo.
 */
@Injectable()
export class PostCallService {
  private readonly logger = new Logger(PostCallService.name);

  constructor(private readonly config: ConfigService) {}

  async analyze(transcript: TranscriptTurn[]): Promise<CallOutcome | null> {
    const apiKey = this.config.get<string>('SARVAM_API_KEY');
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
        summary: str(o.summary),
      };
    } catch (error) {
      this.logger.error(`Call analysis failed: ${error instanceof Error ? error.message : error}`);
      return null;
    }
  }

  /** Posts a demo request to the sales Slack channel (incoming webhook). Returns whether it was sent. */
  async notifySlack(outcome: CallOutcome, call: { id: string; phoneNumber: string; contactName?: string | null; campaignName?: string | null }): Promise<boolean> {
    const webhook = this.config.get<string>('SLACK_WEBHOOK_URL');
    if (!webhook) {
      this.logger.warn('SLACK_WEBHOOK_URL is not set; demo request was not sent to Slack');
      return false;
    }

    const field = (label: string, value: string) => ({ type: 'mrkdwn', text: `*${label}*\n${value || '_not provided_'}` });
    const phone = outcome.callbackPhone || call.phoneNumber;
    const link = this.config.get<string>('PUBLIC_APP_URL');
    const blocks: unknown[] = [
      { type: 'header', text: { type: 'plain_text', text: 'New demo request from the AI sales call' } },
      {
        type: 'section',
        fields: [
          field('Name', outcome.customerName || call.contactName || ''),
          field('Phone', phone),
          field('Lab', outcome.labName),
          field('City / area', outcome.area),
          field('Using today', outcome.currentSoftware),
          field('Email', outcome.customerEmail ? outcome.customerEmail : '⚠️ not captured, please ask on the callback'),
        ],
      },
      ...(outcome.summary ? [{ type: 'section', text: { type: 'mrkdwn', text: `*Summary*\n${outcome.summary}` } }] : []),
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `${call.campaignName ? `Campaign: ${call.campaignName} · ` : ''}${link ? `<${link}/calls.html|Open the conversation>` : 'Call ' + call.id}`,
          },
        ],
      },
    ];

    try {
      const response = await fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `New demo request: ${outcome.customerName || call.contactName || phone} (${phone})`,
          blocks,
        }),
      });
      if (!response.ok) throw new Error(`Slack returned ${response.status}: ${(await response.text()).slice(0, 120)}`);
      this.logger.log(`Demo request sent to Slack for ${outcome.customerName || phone}`);
      return true;
    } catch (error) {
      this.logger.error(`Failed to post to Slack: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  }
}
