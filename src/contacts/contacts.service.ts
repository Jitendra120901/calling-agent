import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { parse } from 'csv-parse/sync';
import { In, Repository } from 'typeorm';
import { ConsentStatus, Contact } from './contact.entity';
import { CreateContactDto } from './dto/create-contact.dto';

const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export interface ImportSummary {
  imported: number;
  updated: number;
  skipped: Array<{ row: number; reason: string }>;
}

@Injectable()
export class ContactsService {
  constructor(
    @InjectRepository(Contact)
    private readonly contacts: Repository<Contact>,
  ) {}

  create(userId: string, dto: CreateContactDto): Promise<Contact> {
    const contact = this.contacts.create({ ...dto, userId });
    return this.contacts.save(contact);
  }

  findAll(userId: string, filters: { doNotCall?: boolean } = {}): Promise<Contact[]> {
    return this.contacts.find({ where: { userId, ...filters }, order: { createdAt: 'DESC' } });
  }

  findByPhoneNumber(userId: string, phoneNumber: string): Promise<Contact | null> {
    return this.contacts.findOne({ where: { userId, phoneNumber } });
  }

  async markDoNotCall(userId: string, phoneNumber: string): Promise<Contact | null> {
    const contact = await this.findByPhoneNumber(userId, phoneNumber);
    if (!contact) {
      return null;
    }
    contact.doNotCall = true;
    contact.consentStatus = ConsentStatus.REVOKED;
    return this.contacts.save(contact);
  }

  async markCallable(userId: string, phoneNumber: string): Promise<Contact | null> {
    const contact = await this.findByPhoneNumber(userId, phoneNumber);
    if (!contact) {
      return null;
    }
    contact.doNotCall = false;
    contact.consentStatus = ConsentStatus.GRANTED;
    return this.contacts.save(contact);
  }

  /**
   * Expects a CSV with headers `name,phone_number`. Phone numbers must
   * already be in E.164 format (+countrycode...) — this does not attempt
   * to guess a country code for bare local numbers.
   */
  async importCsv(userId: string, buffer: Buffer): Promise<ImportSummary> {
    const rows: Array<Record<string, string>> = parse(buffer, {
      columns: (header: string[]) => header.map((h) => h.trim().toLowerCase()),
      skip_empty_lines: true,
      trim: true,
    });

    const summary: ImportSummary = { imported: 0, updated: 0, skipped: [] };

    for (const [index, row] of rows.entries()) {
      const rowNumber = index + 2; // +1 for header, +1 for 1-based rows
      const phoneNumber = row['phone_number'] ?? row['phone'] ?? '';
      const name = row['name'] ?? undefined;

      if (!E164_REGEX.test(phoneNumber)) {
        summary.skipped.push({ row: rowNumber, reason: `invalid phone_number: "${phoneNumber}"` });
        continue;
      }

      const existing = await this.findByPhoneNumber(userId, phoneNumber);
      if (existing) {
        if (name && name !== existing.name) {
          existing.name = name;
          await this.contacts.save(existing);
        }
        summary.updated += 1;
        continue;
      }

      await this.contacts.save(this.contacts.create({ name, phoneNumber, userId }));
      summary.imported += 1;
    }

    return summary;
  }

  findManyByIds(userId: string, ids: string[]): Promise<Contact[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }
    return this.contacts.findBy({ id: In(ids), userId });
  }
}
