import 'reflect-metadata';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { Contact } from '../contacts/contact.entity';
import { Campaign } from '../campaigns/campaign.entity';
import { Call } from '../calls/call.entity';

config();

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'postgres',
  password: process.env.DB_PASSWORD ?? 'postgres',
  database: process.env.DB_DATABASE ?? 'calling_agent',
  entities: [Contact, Campaign, Call],
  migrations: ['src/database/migrations/*.ts'],
  synchronize: false,
});
