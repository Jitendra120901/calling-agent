import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser, RequestUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ContactsService } from './contacts.service';
import { CreateContactDto } from './dto/create-contact.dto';
import { OptOutDto } from './dto/opt-out.dto';

@Controller('contacts')
@UseGuards(JwtAuthGuard)
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateContactDto) {
    return this.contacts.create(user.id, dto);
  }

  @Get()
  findAll(@CurrentUser() user: RequestUser, @Query('doNotCall') doNotCall?: string) {
    const filters = doNotCall === undefined ? {} : { doNotCall: doNotCall === 'true' };
    return this.contacts.findAll(user.id, filters);
  }

  @Post('import')
  @UseInterceptors(FileInterceptor('file'))
  async import(@CurrentUser() user: RequestUser, @UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('Upload a CSV or Excel (.xlsx) file as multipart field "file"');
    }
    return this.contacts.importFile(user.id, file.buffer, file.originalname);
  }

  @Post('opt-out')
  async optOut(@CurrentUser() user: RequestUser, @Body() dto: OptOutDto) {
    const contact = await this.contacts.markDoNotCall(user.id, dto.phoneNumber);
    if (!contact) {
      throw new NotFoundException(`No contact found for ${dto.phoneNumber}`);
    }
    return contact;
  }

  @Post('opt-in')
  async optIn(@CurrentUser() user: RequestUser, @Body() dto: OptOutDto) {
    const contact = await this.contacts.markCallable(user.id, dto.phoneNumber);
    if (!contact) {
      throw new NotFoundException(`No contact found for ${dto.phoneNumber}`);
    }
    return contact;
  }
}
