import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Controller('config')
export class AppController {
  constructor(private readonly config: ConfigService) {}

  @Get()
  getDefaults() {
    return {
      defaultAgentId: this.config.get<string>('ELEVENLABS_AGENT_ID') ?? null,
      defaultAgentPhoneNumberId: this.config.get<string>('ELEVENLABS_AGENT_PHONE_NUMBER_ID') ?? null,
    };
  }
}
