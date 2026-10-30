import { IsString, Matches } from 'class-validator';

const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export class OptOutDto {
  @IsString()
  @Matches(E164_REGEX, { message: 'phoneNumber must be in E.164 format, e.g. +919876543210' })
  phoneNumber: string;
}
