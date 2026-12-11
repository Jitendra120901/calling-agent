import { join } from 'path';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { CallsModule } from './calls/calls.module';
import { Call } from './calls/call.entity';
import { CampaignsModule } from './campaigns/campaigns.module';
import { Campaign } from './campaigns/campaign.entity';
import { ContactsModule } from './contacts/contacts.module';
import { Contact } from './contacts/contact.entity';
import { ElevenLabsModule } from './elevenlabs/elevenlabs.module';
import { QueueModule } from './queue/queue.module';
import { User } from './users/user.entity';
import { UsersModule } from './users/users.module';
import { AiKey } from './ai-settings/ai-key.entity';
import { AiSetting } from './ai-settings/ai-setting.entity';
import { AiSettingsModule } from './ai-settings/ai-settings.module';
import { VoiceAgentModule } from './voice-agent/voice-agent.module';
import { WebhooksModule } from './webhooks/webhooks.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'better-sqlite3',
        database: join(process.cwd(), config.get<string>('DB_PATH', 'data/calling-agent.sqlite')),
        entities: [User, Contact, Campaign, Call, AiKey, AiSetting],
        // Migrations only — never auto-sync a database that has real data.
        synchronize: false,
      }),
    }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
          password: config.get<string>('REDIS_PASSWORD') || undefined,
        },
      }),
    }),
    UsersModule,
    AuthModule,
    ElevenLabsModule,
    ContactsModule,
    CampaignsModule,
    CallsModule,
    QueueModule,
    WebhooksModule,
    VoiceAgentModule,
    AiSettingsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
