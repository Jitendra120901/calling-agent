import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../users/user.entity';

/** Which AI a user's calls run on. No row (or null) means the server default. */
@Entity('ai_settings')
@Index('IDX_ai_settings_user', ['userId'], { unique: true })
export class AiSetting {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'user_id' })
  userId: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  activeProvider: string | null;

  @UpdateDateColumn({ type: 'datetime' })
  updatedAt: Date;
}
