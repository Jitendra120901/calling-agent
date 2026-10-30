import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { CallsService } from './calls.service';
import { CallStatus } from './call.entity';

@Controller('calls')
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Get()
  findAll(@Query('campaignId') campaignId?: string, @Query('status') status?: CallStatus) {
    return this.calls.findAll({ campaignId, status });
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.calls.findOne(id);
  }
}
