import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CampaignsService } from './campaigns.service';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { EnrollContactsDto } from './dto/enroll-contacts.dto';

@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Post()
  create(@Body() dto: CreateCampaignDto) {
    return this.campaigns.create(dto);
  }

  @Get()
  findAll() {
    return this.campaigns.findAll();
  }

  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const campaign = await this.campaigns.findOne(id);
    const stats = await this.campaigns.stats(id);
    return { ...campaign, stats };
  }

  @Post(':id/contacts')
  enrollContacts(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EnrollContactsDto) {
    return this.campaigns.enrollContacts(id, dto);
  }

  @Post(':id/start')
  start(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.start(id);
  }

  @Post(':id/pause')
  pause(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.pause(id);
  }
}
