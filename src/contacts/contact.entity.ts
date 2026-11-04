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
import { User } from '../users/user.entity';

export enum ConsentStatus {
  UNKNOWN = 'unknown',
  GRANTED = 'granted',
  REVOKED = 'revoked',
}

@Entity('contacts')
@Index(['userId', 'phoneNumber'], { unique: true })
export class Contact {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'user_id' })
  userId: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  name: string | null;

  // E.164 format, e.g. +91XXXXXXXXXX
  @Column({ type: 'varchar', length: 20 })
  phoneNumber: string;

  @Column({ type: 'simple-enum', enum: ConsentStatus, default: ConsentStatus.UNKNOWN })
  consentStatus: ConsentStatus;

  @Column({ type: 'boolean', default: false })
  doNotCall: boolean;

  @Column({ type: 'simple-json', nullable: true })
  metadata: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'datetime' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime' })
  updatedAt: Date;
}
