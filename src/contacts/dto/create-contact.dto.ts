import { IsBoolean, IsEnum, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { ConsentStatus } from '../contact.entity';

const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export class CreateContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  name?: string;

  @IsString()
  @Matches(E164_REGEX, { message: 'phoneNumber must be in E.164 format, e.g. +91XXXXXXXXXX' })
  phoneNumber: string;

  @IsOptional()
  @IsEnum(ConsentStatus)
  consentStatus?: ConsentStatus;

  @IsOptional()
  @IsBoolean()
  doNotCall?: boolean;
}
