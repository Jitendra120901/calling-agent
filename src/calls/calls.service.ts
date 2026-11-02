import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Call, CallStatus } from './call.entity';

@Injectable()
export class CallsService {
  constructor(
    @InjectRepository(Call)
    private readonly calls: Repository<Call>,
  ) {}

  findAll(filters: { campaignId?: string; status?: CallStatus } = {}): Promise<Call[]> {
    return this.calls.find({
      where: filters,
      relations: { contact: true },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string): Promise<Call> {
    const call = await this.calls.findOne({ where: { id }, relations: { contact: true, campaign: true } });
    if (!call) {
      throw new NotFoundException(`Call ${id} not found`);
    }
    return call;
  }

  findById(id: string): Promise<Call | null> {
    return this.calls.findOne({ where: { id }, relations: { contact: true, campaign: true } });
  }

  findByConversationId(conversationId: string): Promise<Call | null> {
    return this.calls.findOne({ where: { conversationId }, relations: { contact: true, campaign: true } });
  }

  save(call: Call): Promise<Call> {
    return this.calls.save(call);
  }
}
