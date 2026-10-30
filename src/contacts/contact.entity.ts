import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum ConsentStatus {
  UNKNOWN = 'unknown',
  GRANTED = 'granted',
  REVOKED = 'revoked',
}

@Entity('contacts')
export class Contact {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  name: string | null;

  // E.164 format, e.g. +919876543210
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 20 })
  phoneNumber: string;

  @Column({ type: 'enum', enum: ConsentStatus, default: ConsentStatus.UNKNOWN })
  consentStatus: ConsentStatus;

  @Column({ type: 'boolean', default: false })
  doNotCall: boolean;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
