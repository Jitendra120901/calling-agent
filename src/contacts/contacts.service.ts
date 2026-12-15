import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { parse } from 'csv-parse/sync';
import { readSheet } from 'read-excel-file/node';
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
   * Reads a CSV or Excel (.xlsx) file. It looks for a name column ("name" or
   * "decision-maker name") and a phone column ("phone_number", "phone" or
   * "mobile"). Numbers like "+91-98765 43210" or a bare ten-digit Indian
   * number are cleaned up to +91XXXXXXXXXX; other numbers must be +countrycode.
   */
  async importFile(userId: string, buffer: Buffer, fileName = ''): Promise<ImportSummary> {
    const rows = await this.readRows(buffer, fileName);
    return this.importRows(userId, rows);
  }

  private async readRows(buffer: Buffer, fileName: string): Promise<Array<Record<string, string>>> {
    const isExcel = /\.xlsx$/i.test(fileName) || (buffer[0] === 0x50 && buffer[1] === 0x4b);
    if (/\.xls$/i.test(fileName)) {
      throw new BadRequestException('Old .xls files are not supported. Save the file as .xlsx or .csv and upload again.');
    }
    let matrix: unknown[][];
    if (isExcel) {
      try {
        matrix = (await readSheet(buffer)) as unknown[][];
      } catch {
        throw new BadRequestException('Could not read that Excel file. Make sure it is a valid .xlsx file.');
      }
    } else {
      matrix = parse(buffer, { skip_empty_lines: true, trim: true, relax_column_count: true, bom: true }) as string[][];
    }
    if (matrix.length < 2) return [];
    const header = matrix[0].map((h) => String(h ?? '').trim().toLowerCase());
    return matrix.slice(1).map((cells) => {
      const row: Record<string, string> = {};
      header.forEach((h, i) => {
        if (h) row[h] = String(cells[i] ?? '').trim();
      });
      return row;
    });
  }

  private cleanPhone(raw: string): string {
    const digits = raw.replace(/[^\d+]/g, '');
    if (/^\d{10}$/.test(digits)) return '+91' + digits;
    if (/^0\d{10}$/.test(digits)) return '+91' + digits.slice(1);
    if (/^91\d{10}$/.test(digits)) return '+' + digits;
    return digits;
  }

  async importRows(userId: string, rows: Array<Record<string, string>>): Promise<ImportSummary> {
    const summary: ImportSummary = { imported: 0, updated: 0, skipped: [] };

    for (const [index, row] of rows.entries()) {
      const rowNumber = index + 2; // +1 for header, +1 for 1-based rows
      const phoneNumber = this.cleanPhone(row['phone_number'] ?? row['phone'] ?? row['mobile'] ?? row['mobile_number'] ?? '');
      const name = (row['name'] || row['decision-maker name'] || row['contact name'] || '').replace(/^(ms|mr|mrs)\.?\s+/i, '') || undefined;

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
