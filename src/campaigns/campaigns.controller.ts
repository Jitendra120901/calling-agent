import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CampaignsService } from './campaigns.service';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { EnrollContactsDto } from './dto/enroll-contacts.dto';

@Controller('campaigns')
@UseGuards(JwtAuthGuard)
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateCampaignDto) {
    return this.campaigns.create(user.id, dto);
  }

  @Get()
  findAll(@CurrentUser() user: RequestUser) {
    return this.campaigns.findAll(user.id);
  }

  @Get(':id')
  async findOne(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const campaign = await this.campaigns.findOne(user.id, id);
    const stats = await this.campaigns.stats(user.id, id);
    return { ...campaign, stats };
  }

  @Post(':id/contacts')
  enrollContacts(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnrollContactsDto,
  ) {
    return this.campaigns.enrollContacts(user.id, id, dto);
  }

  @Post(':id/start')
  start(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.start(user.id, id);
  }

  @Post(':id/restart')
  restart(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.restart(user.id, id);
  }

  @Post(':id/end')
  end(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.end(user.id, id);
  }

  @Post(':id/pause')
  pause(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.pause(user.id, id);
  }
}
