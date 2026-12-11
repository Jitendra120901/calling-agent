import { Logger } from '@nestjs/common';
import WebSocket from 'ws';

export interface AgentHandlers {
  onAudio: (pcm16k: Buffer) => void;
  onUserText: (text: string) => void;
  onAgentText: (text: string) => void;
  /** The caller spoke over the agent: stop playing whatever is still queued. */
  onInterrupt: () => void;
  onClose: (reason: string) => void;
}

// ElevenLabs takes ~100ms of 16-bit mono 16kHz audio per message (3200 bytes).
const CHUNK_BYTES = 3200;

/**
 * One live conversation with an ElevenLabs agent (the agent listens, thinks and
 * speaks inside ElevenLabs, using its own prompt, voice and settings). We only
 * ferry audio and read back the transcript.
 */
export class ElevenLabsAgentSession {
  private readonly logger = new Logger(ElevenLabsAgentSession.name);
  private ws: WebSocket | null = null;
  private ready = false;
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  conversationId = '';

  /** Resolves once the agent has accepted the conversation. */
  async connect(
    apiKey: string,
    agentId: string,
    variables: Record<string, string>,
    handlers: AgentHandlers,
  ): Promise<void> {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { 'xi-api-key': apiKey }, signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) throw new Error(`ElevenLabs would not open the agent (HTTP ${res.status})`);
    const { signed_url: signedUrl } = (await res.json()) as { signed_url: string };

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(signedUrl);
      this.ws = ws;
      const fail = setTimeout(() => reject(new Error('The agent did not answer in time')), 12_000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'conversation_initiation_client_data', dynamic_variables: variables }));
      });

      ws.on('message', (data) => {
        let msg: any;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          return;
        }
        switch (msg.type) {
          case 'conversation_initiation_metadata': {
            const meta = msg.conversation_initiation_metadata_event ?? {};
            const out = String(meta.agent_output_audio_format ?? '');
            const inp = String(meta.user_input_audio_format ?? '');
            this.conversationId = String(meta.conversation_id ?? '');
            if ((out && out !== 'pcm_16000') || (inp && inp !== 'pcm_16000')) {
              clearTimeout(fail);
              ws.close();
              reject(new Error(`The agent uses ${inp}/${out} audio; it must be set to PCM 16000 Hz in ElevenLabs (Agent > Voice/Advanced).`));
              return;
            }
            this.ready = true;
            clearTimeout(fail);
            resolve();
            break;
          }
          case 'audio': {
            const b64: string | undefined = msg.audio_event?.audio_base_64;
            if (b64) handlers.onAudio(Buffer.from(b64, 'base64'));
            break;
          }
          case 'user_transcript': {
            const t = msg.user_transcription_event?.user_transcript;
            if (t) handlers.onUserText(String(t));
            break;
          }
          case 'agent_response': {
            const t = msg.agent_response_event?.agent_response;
            if (t) handlers.onAgentText(String(t));
            break;
          }
          case 'interruption':
            handlers.onInterrupt();
            break;
          case 'ping':
            ws.send(JSON.stringify({ type: 'pong', event_id: msg.ping_event?.event_id }));
            break;
          case 'client_tool_call':
            // This bridge doesn't run client-side tools; tell the agent so it doesn't wait forever.
            ws.send(
              JSON.stringify({
                type: 'client_tool_result',
                tool_call_id: msg.client_tool_call?.tool_call_id,
                result: 'Not available on phone calls',
                is_error: true,
              }),
            );
            break;
          default:
            break;
        }
      });

      ws.on('error', (err) => {
        clearTimeout(fail);
        this.logger.error(`Agent connection error: ${err.message}`);
        reject(err);
      });
      ws.on('close', (code, reason) => {
        clearTimeout(fail);
        this.ready = false;
        handlers.onClose(`code=${code} ${reason.toString()}`.trim());
      });
    });
  }

  /** Feed the caller's audio (any frame size); it is batched into ~100ms messages. */
  sendAudio(frame: Buffer): void {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    this.pending.push(frame);
    this.pendingBytes += frame.length;
    if (this.pendingBytes < CHUNK_BYTES) return;
    const chunk = Buffer.concat(this.pending);
    this.pending = [];
    this.pendingBytes = 0;
    this.ws.send(JSON.stringify({ user_audio_chunk: chunk.toString('base64') }));
  }

  close(): void {
    this.ready = false;
    this.ws?.close();
    this.ws = null;
  }
}
