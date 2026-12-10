import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateCampaignDto {
  @IsString()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  agentId?: string;

  @IsOptional()
  @IsString()
  agentPhoneNumberId?: string;

  @IsOptional()
  @IsString()
  firstMessageTemplate?: string;
}
