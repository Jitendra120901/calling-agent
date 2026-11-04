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

  findAll(userId: string, filters: { campaignId?: string; status?: CallStatus } = {}): Promise<Call[]> {
    return this.calls.find({
      where: { campaign: { userId }, ...filters },
      relations: { contact: true, campaign: true },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(userId: string, id: string): Promise<Call> {
    const call = await this.calls.findOne({
      where: { id, campaign: { userId } },
      relations: { contact: true, campaign: true },
    });
    if (!call) {
      throw new NotFoundException(`Call ${id} not found`);
    }
    return call;
  }

  // Used by system flows (dispatch worker, post-call webhook) which already
  // operate on a specific, already-scoped call — no authenticated user in
  // context, so these intentionally don't take/check a userId.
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
