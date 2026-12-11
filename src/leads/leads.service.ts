import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface DemoLead {
  name: string;
  phone: string;
  email?: string;
  organisationName: string;
  message: string;
}

// The contact-us API validates that email, organisation_name and message are
// non-empty (and email well-formed). Calls don't collect an email, so a neutral
// placeholder on a reserved domain (it can never receive mail) stands in.
export const PLACEHOLDER_EMAIL = 'not-provided@example.com';

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);
  private readonly contactApiUrl: string;

  constructor(private readonly config: ConfigService) {
    this.contactApiUrl = this.required('SPECIGO_CONTACT_API_URL');
  }

  private required(key: string): string {
    const value = this.config.get<string>(key);
    if (!value) {
      throw new InternalServerErrorException(`Missing required env var: ${key}`);
    }
    return value;
  }

  async submitDemoRequest(lead: DemoLead): Promise<void> {
    const response = await fetch(this.contactApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: lead.name,
        phone: lead.phone,
        email: lead.email || PLACEHOLDER_EMAIL,
        organisation_name: lead.organisationName || 'Not provided',
        message: lead.message,
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`SpeciGo contact-us API returned ${response.status}: ${body}`);
    }

    this.logger.log(`Demo lead submitted for ${lead.name} (${lead.phone})`);
  }
}
