import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, RequestUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AiProviderName } from '../voice-agent/ai-provider';
import { AiSettingsService, PROVIDER_NAMES } from './ai-settings.service';

class TestKeyDto {
  @IsIn(PROVIDER_NAMES)
  provider: AiProviderName;

  @IsString()
  @MinLength(8)
  @MaxLength(400)
  @Matches(/^\S+$/, { message: 'apiKey must not contain spaces' })
  apiKey: string;

  // Only for an ElevenLabs agent.
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{6,100}$/, { message: 'agentId looks wrong (letters, numbers, - and _ only)' })
  agentId?: string;
}

class ConnectDto extends TestKeyDto {
  @IsOptional()
  @IsBoolean()
  makeActive?: boolean;
}

class ActiveDto {
  @IsIn(PROVIDER_NAMES)
  provider: AiProviderName;
}

@Controller('ai-settings')
@UseGuards(JwtAuthGuard)
export class AiSettingsController {
  constructor(private readonly settings: AiSettingsService) {}

  @Get()
  overview(@CurrentUser() user: RequestUser) {
    return this.settings.overview(user.id);
  }

  /** Tries the key with a small real request without saving anything. */
  @Post('test')
  test(@Body() dto: TestKeyDto) {
    return this.settings.verify(dto.provider, dto.apiKey, dto.agentId);
  }

  /** Tests the key and, if it works, saves it (and optionally switches calls to it). */
  @Post('connect')
  connect(@CurrentUser() user: RequestUser, @Body() dto: ConnectDto) {
    return this.settings.connect(user.id, dto.provider, dto.apiKey, dto.makeActive === true, dto.agentId);
  }

  @Post('active')
  setActive(@CurrentUser() user: RequestUser, @Body() dto: ActiveDto) {
    return this.settings.setActive(user.id, dto.provider);
  }

  @Delete(':provider')
  disconnect(@CurrentUser() user: RequestUser, @Param('provider') provider: string) {
    if (!(PROVIDER_NAMES as string[]).includes(provider)) return this.settings.overview(user.id);
    return this.settings.disconnect(user.id, provider as AiProviderName);
  }
}
