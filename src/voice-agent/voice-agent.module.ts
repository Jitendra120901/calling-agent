import { Module } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.module';
import { GnaniSttService } from './gnani-stt.service';
import { GnaniTtsService } from './gnani-tts.service';
import { ElevenLabsTtsService } from './elevenlabs-tts.service';
import { SarvamSttService } from './sarvam-stt.service';
import { SarvamTtsService } from './sarvam-tts.service';
import { GnaniLlmService } from './gnani-llm.service';
import { LiveKitTokenService } from './livekit-token.service';
import { VoiceAgentService } from './voice-agent.service';
import { OutboundCallService } from './outbound-call.service';
import { PostCallService } from './post-call.service';
import { ElevenLabsAgentService } from './elevenlabs-agent.service';

@Module({
  imports: [LeadsModule],
  providers: [
    GnaniSttService,
    GnaniTtsService,
    ElevenLabsTtsService,
    SarvamSttService,
    SarvamTtsService,
    GnaniLlmService,
    LiveKitTokenService,
    VoiceAgentService,
    OutboundCallService,
    PostCallService,
    ElevenLabsAgentService,
  ],
  exports: [VoiceAgentService, OutboundCallService, PostCallService],
})
export class VoiceAgentModule {}
