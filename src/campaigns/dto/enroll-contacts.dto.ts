import { ArrayNotEmpty, IsArray, IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class EnrollContactsDto {
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  contactIds?: string[];

  // Enroll every contact that is not suppressed (doNotCall = false).
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}
