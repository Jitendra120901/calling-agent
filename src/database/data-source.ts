import { join } from 'path';
import 'reflect-metadata';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { Contact } from '../contacts/contact.entity';
import { Campaign } from '../campaigns/campaign.entity';
import { Call } from '../calls/call.entity';
import { User } from '../users/user.entity';

config();

export const AppDataSource = new DataSource({
  type: 'better-sqlite3',
  database: join(process.cwd(), process.env.DB_PATH ?? 'data/calling-agent.sqlite'),
  entities: [User, Contact, Campaign, Call],
  migrations: ['src/database/migrations/*.ts'],
  synchronize: false,
});
