import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity';

export enum CampaignStatus {
  DRAFT = 'draft',
  RUNNING = 'running',
  PAUSED = 'paused',
  COMPLETED = 'completed',
}

@Entity('campaigns')
export class Campaign {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'user_id' })
  userId: string;

  @Column({ type: 'varchar', length: 150 })
  name: string;

  // ElevenLabs agent id to use for every call in this campaign.
  @Column({ type: 'varchar', length: 100 })
  agentId: string;

  // Overrides ELEVENLABS_AGENT_PHONE_NUMBER_ID for this campaign; falls back
  // to the env default when null.
  @Column({ type: 'varchar', length: 100, nullable: true })
  agentPhoneNumberId: string | null;

  // Optional template for the agent's first line, e.g. "Hi {{name}}, ...".
  // {{name}} is resolved per-contact and passed as a dynamic variable.
  @Column({ type: 'text', nullable: true })
  firstMessageTemplate: string | null;

  @Column({ type: 'simple-enum', enum: CampaignStatus, default: CampaignStatus.DRAFT })
  status: CampaignStatus;

  @CreateDateColumn({ type: 'datetime' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime' })
  updatedAt: Date;
}
