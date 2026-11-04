import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CallsService } from './calls.service';
import { CallStatus } from './call.entity';

@Controller('calls')
@UseGuards(JwtAuthGuard)
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Get()
  findAll(@CurrentUser() user: RequestUser, @Query('campaignId') campaignId?: string, @Query('status') status?: CallStatus) {
    return this.calls.findAll(user.id, { campaignId, status });
  }

  @Get(':id')
  findOne(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.calls.findOne(user.id, id);
  }
}
