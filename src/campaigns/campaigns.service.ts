import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { In, Repository } from 'typeorm';
import { ContactsService } from '../contacts/contacts.service';
import { Call, CallStatus } from '../calls/call.entity';
import { Campaign, CampaignStatus } from './campaign.entity';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { EnrollContactsDto } from './dto/enroll-contacts.dto';
import { CALL_DISPATCH_JOB, CALL_DISPATCH_QUEUE } from '../queue/constants';
import { OutboundCallService } from '../voice-agent/outbound-call.service';

@Injectable()
export class CampaignsService {
  constructor(
    @InjectRepository(Campaign)
    private readonly campaigns: Repository<Campaign>,
    @InjectRepository(Call)
    private readonly calls: Repository<Call>,
    private readonly contactsService: ContactsService,
    @InjectQueue(CALL_DISPATCH_QUEUE)
    private readonly dispatchQueue: Queue,
    private readonly outboundCall: OutboundCallService,
  ) {}

  create(userId: string, dto: CreateCampaignDto): Promise<Campaign> {
    return this.campaigns.save(this.campaigns.create({ ...dto, agentId: dto.agentId ?? 'sneha', userId }));
  }

  async findAll(userId: string): Promise<Campaign[]> {
    const campaigns = await this.campaigns.find({ where: { userId }, order: { createdAt: 'DESC' } });
    await Promise.all(
      campaigns
        .filter((c) => c.status === CampaignStatus.RUNNING)
        .map((c) => this.reconcileStatus(c)),
    );
    return campaigns;
  }

  async findOne(userId: string, id: string): Promise<Campaign> {
    const campaign = await this.campaigns.findOne({ where: { id, userId } });
    if (!campaign) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }
    if (campaign.status === CampaignStatus.RUNNING) {
      await this.reconcileStatus(campaign);
    }
    return campaign;
  }

  async stats(userId: string, id: string) {
    await this.findOne(userId, id);
    const rows: Array<{ status: CallStatus; count: string }> = await this.calls
      .createQueryBuilder('call')
      .select('call.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('call.campaign_id = :id', { id })
      .groupBy('call.status')
      .getRawMany();

    return rows.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = Number(row.count);
      return acc;
    }, {});
  }

  /**
   * Creates one queued Call row per eligible contact. Contacts already
   * enrolled in this campaign, or flagged doNotCall, are skipped.
   */
  async enrollContacts(userId: string, campaignId: string, dto: EnrollContactsDto) {
    const campaign = await this.findOne(userId, campaignId);

    if (!dto.all && (!dto.contactIds || dto.contactIds.length === 0)) {
      throw new BadRequestException('Provide contactIds or set all: true');
    }

    const contacts = dto.all
      ? await this.contactsService.findAll(userId, { doNotCall: false })
      : (await this.contactsService.findManyByIds(userId, dto.contactIds ?? [])).filter(
          (c) => !c.doNotCall,
        );

    const existing = await this.calls.find({
      where: { campaignId: campaign.id },
      select: ['contactId'],
    });
    const alreadyEnrolled = new Set(existing.map((c) => c.contactId));

    const toEnroll = contacts.filter((c) => !alreadyEnrolled.has(c.id));

    const rows = toEnroll.map((contact) =>
      this.calls.create({
        campaignId: campaign.id,
        contactId: contact.id,
        status: CallStatus.QUEUED,
      }),
    );

    await this.calls.save(rows);

    return { enrolled: rows.length, skipped: contacts.length - rows.length };
  }

  /**
   * Flips the campaign to running and pushes every queued call onto the
   * dispatch queue. Actual outbound-call concurrency is controlled by the
   * BullMQ worker's concurrency setting (CALL_DISPATCH_CONCURRENCY env
   * var), shared across all running campaigns — not per-campaign.
   */
  async start(userId: string, campaignId: string) {
    const campaign = await this.findOne(userId, campaignId);
    campaign.status = CampaignStatus.RUNNING;
    await this.campaigns.save(campaign);

    const queuedCalls = await this.calls.find({
      where: { campaignId, status: CallStatus.QUEUED },
    });

    for (const call of queuedCalls) {
      await this.dispatchQueue.remove(call.id).catch(() => undefined);
      await this.dispatchQueue.add(
        CALL_DISPATCH_JOB,
        { callId: call.id },
        {
          jobId: call.id,
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    }

    return { campaign, queued: queuedCalls.length };
  }

  /**
   * Runs a finished campaign again from scratch: every contact's call goes back
   * to the queue with its previous result cleared, contacts added since are
   * enrolled, and the campaign starts. Refuses while a call is still live.
   */
  async restart(userId: string, campaignId: string) {
    await this.findOne(userId, campaignId);

    const live = await this.calls.count({
      where: { campaignId, status: In([CallStatus.DISPATCHING, CallStatus.INITIATED, CallStatus.IN_PROGRESS]) },
    });
    if (live > 0) {
      throw new BadRequestException(`${live} call(s) are still in progress. End the campaign first, or wait for them to finish.`);
    }

    await this.calls.update(
      { campaignId },
      {
        status: CallStatus.QUEUED,
        attempts: 0,
        errorMessage: null,
        durationSeconds: null,
        summary: null,
        callSuccessful: null,
        transcript: null,
        analysis: null,
        conversationId: null,
        providerCallId: null,
        startedAt: null,
        completedAt: null,
      },
    );
    await this.enrollContacts(userId, campaignId, { all: true });
    return this.start(userId, campaignId);
  }

  async pause(userId: string, campaignId: string) {
    const campaign = await this.findOne(userId, campaignId);
    campaign.status = CampaignStatus.PAUSED;
    return this.campaigns.save(campaign);
  }

  /**
   * Ends a campaign for good: nothing more is dialed, calls that haven't
   * started are skipped, and calls currently ringing or in conversation are
   * hung up. (Start can still be pressed later to run it again.)
   */
  async end(userId: string, campaignId: string) {
    const campaign = await this.findOne(userId, campaignId);
    campaign.status = CampaignStatus.COMPLETED;
    await this.campaigns.save(campaign);

    const queued = await this.calls.find({ where: { campaignId, status: CallStatus.QUEUED } });
    for (const call of queued) {
      await this.dispatchQueue.remove(call.id).catch(() => undefined);
      call.status = CallStatus.SKIPPED;
      call.errorMessage = 'Campaign ended before this call was dialed';
    }
    if (queued.length) await this.calls.save(queued);

    const live = await this.calls.find({
      where: { campaignId, status: In([CallStatus.DISPATCHING, CallStatus.INITIATED, CallStatus.IN_PROGRESS]) },
    });
    await Promise.all(live.map((call) => this.outboundCall.hangUp(`call-${call.id}`)));

    return { campaign, skipped: queued.length, hungUp: live.length };
  }

  /**
   * Flips a running campaign to COMPLETED once every enrolled call has
   * reached a terminal state. Call this after any call is saved with a
   * terminal status. No-op for campaigns that are draft/paused/completed,
   * or that have no calls enrolled yet. Called from system flows (dispatch
   * worker, post-call webhook) with no authenticated user in context, so
   * it intentionally doesn't take/check a userId.
   */
  async maybeCompleteCampaign(campaignId: string): Promise<void> {
    const campaign = await this.campaigns.findOne({ where: { id: campaignId } });
    if (!campaign || campaign.status !== CampaignStatus.RUNNING) {
      return;
    }
    await this.reconcileStatus(campaign);
  }

  /**
   * Re-checks a RUNNING campaign's calls and flips it to COMPLETED if none
   * are in flight anymore, mutating the passed-in entity in place. This is
   * the same check maybeCompleteCampaign does reactively right after a call
   * finishes — it's duplicated here so that read paths (the campaigns list,
   * a single campaign's detail/stats) self-heal a campaign that's stuck
   * showing RUNNING because the reactive trigger never fired for it (e.g.
   * it finished before this auto-complete logic existed, or a webhook/retry
   * path updated the call without going through the usual completion call).
   */
  private async reconcileStatus(campaign: Campaign): Promise<void> {
    const inFlightStatuses = [
      CallStatus.QUEUED,
      CallStatus.DISPATCHING,
      CallStatus.INITIATED,
      CallStatus.IN_PROGRESS,
    ];
    const [totalCalls, inFlightCalls] = await Promise.all([
      this.calls.count({ where: { campaignId: campaign.id } }),
      this.calls.count({ where: { campaignId: campaign.id, status: In(inFlightStatuses) } }),
    ]);

    if (totalCalls > 0 && inFlightCalls === 0) {
      campaign.status = CampaignStatus.COMPLETED;
      await this.campaigns.save(campaign);
    }
  }
}
