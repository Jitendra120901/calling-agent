import { Module } from '@nestjs/common';
import { GnaniSttService } from './gnani-stt.service';
import { GnaniTtsService } from './gnani-tts.service';
import { GnaniLlmService } from './gnani-llm.service';
import { LiveKitTokenService } from './livekit-token.service';
import { VoiceAgentService } from './voice-agent.service';

@Module({
  providers: [GnaniSttService, GnaniTtsService, GnaniLlmService, LiveKitTokenService, VoiceAgentService],
  exports: [VoiceAgentService],
})
export class VoiceAgentModule {}
