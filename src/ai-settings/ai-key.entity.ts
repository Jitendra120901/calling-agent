import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../users/user.entity';

/** One user's saved API key for one AI provider. The key itself is stored encrypted. */
@Entity('ai_keys')
@Index('IDX_ai_keys_user_provider', ['userId', 'provider'], { unique: true })
export class AiKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'user_id' })
  userId: string;

  @Column({ type: 'varchar', length: 20 })
  provider: string;

  @Column({ type: 'text' })
  encryptedKey: string;

  // Last few characters only, so the page can show which key is saved.
  @Column({ type: 'varchar', length: 8 })
  keyHint: string;

  // Extra, non-secret setting for the provider (the agent ID for an ElevenLabs agent).
  @Column({ type: 'varchar', length: 200, nullable: true })
  extra: string | null;

  @Column({ type: 'datetime', nullable: true })
  verifiedAt: Date | null;

  @CreateDateColumn({ type: 'datetime' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime' })
  updatedAt: Date;
}
