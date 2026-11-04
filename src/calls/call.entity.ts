import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Campaign } from '../campaigns/campaign.entity';
import { Contact } from '../contacts/contact.entity';

export enum CallStatus {
  QUEUED = 'queued',
  DISPATCHING = 'dispatching',
  INITIATED = 'initiated',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  FAILED = 'failed',
  NO_ANSWER = 'no_answer',
  SKIPPED = 'skipped',
}

@Entity('calls')
@Index(['campaign', 'contact'], { unique: true })
export class Call {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Campaign, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'campaign_id' })
  campaign: Campaign;

  @Column({ name: 'campaign_id' })
  campaignId: string;

  @ManyToOne(() => Contact, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'contact_id' })
  contact: Contact;

  @Column({ name: 'contact_id' })
  contactId: string;

  @Index()
  @Column({ type: 'varchar', length: 100, nullable: true })
  conversationId: string | null;

  // Twilio call SID
  @Column({ type: 'varchar', length: 100, nullable: true })
  providerCallId: string | null;

  @Column({ type: 'simple-enum', enum: CallStatus, default: CallStatus.QUEUED })
  status: CallStatus;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ type: 'int', nullable: true })
  durationSeconds: number | null;

  @Column({ type: 'text', nullable: true })
  summary: string | null;

  @Column({ type: 'boolean', nullable: true })
  callSuccessful: boolean | null;

  // Raw transcript turns as returned by ElevenLabs.
  @Column({ type: 'simple-json', nullable: true })
  transcript: unknown[] | null;

  // Raw analysis object from the post-call webhook (summary, extracted
  // data points, evaluation results) kept as-is for anything not yet
  // promoted to its own column.
  @Column({ type: 'simple-json', nullable: true })
  analysis: Record<string, unknown> | null;

  @Column({ type: 'datetime', nullable: true })
  startedAt: Date | null;

  @Column({ type: 'datetime', nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ type: 'datetime' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime' })
  updatedAt: Date;
}
