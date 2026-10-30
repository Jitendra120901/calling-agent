import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ContactsService } from './contacts.service';
import { CreateContactDto } from './dto/create-contact.dto';
import { OptOutDto } from './dto/opt-out.dto';

@Controller('contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Post()
  create(@Body() dto: CreateContactDto) {
    return this.contacts.create(dto);
  }

  @Get()
  findAll(@Query('doNotCall') doNotCall?: string) {
    const filters = doNotCall === undefined ? {} : { doNotCall: doNotCall === 'true' };
    return this.contacts.findAll(filters);
  }

  @Post('import')
  @UseInterceptors(FileInterceptor('file'))
  async import(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('Upload a CSV file as multipart field "file"');
    }
    return this.contacts.importCsv(file.buffer);
  }

  @Post('opt-out')
  async optOut(@Body() dto: OptOutDto) {
    const contact = await this.contacts.markDoNotCall(dto.phoneNumber);
    if (!contact) {
      throw new NotFoundException(`No contact found for ${dto.phoneNumber}`);
    }
    return contact;
  }
}
