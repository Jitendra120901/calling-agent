import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitSchema1735500000000 implements MigrationInterface {
  name = 'InitSchema1735500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);

    await queryRunner.query(`
      CREATE TYPE "contacts_consentstatus_enum" AS ENUM ('unknown', 'granted', 'revoked')
    `);
    await queryRunner.query(`
      CREATE TABLE "contacts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" varchar(150),
        "phoneNumber" varchar(20) NOT NULL,
        "consentStatus" "contacts_consentstatus_enum" NOT NULL DEFAULT 'unknown',
        "doNotCall" boolean NOT NULL DEFAULT false,
        "metadata" jsonb,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contacts" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_contacts_phoneNumber" ON "contacts" ("phoneNumber")
    `);

    await queryRunner.query(`
      CREATE TYPE "campaigns_status_enum" AS ENUM ('draft', 'running', 'paused', 'completed')
    `);
    await queryRunner.query(`
      CREATE TABLE "campaigns" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" varchar(150) NOT NULL,
        "agentId" varchar(100) NOT NULL,
        "agentPhoneNumberId" varchar(100),
        "firstMessageTemplate" text,
        "status" "campaigns_status_enum" NOT NULL DEFAULT 'draft',
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_campaigns" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TYPE "calls_status_enum" AS ENUM (
        'queued', 'dispatching', 'initiated', 'in_progress',
        'completed', 'failed', 'no_answer', 'skipped'
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "calls" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "campaign_id" uuid NOT NULL,
        "contact_id" uuid NOT NULL,
        "conversationId" varchar(100),
        "providerCallId" varchar(100),
        "status" "calls_status_enum" NOT NULL DEFAULT 'queued',
        "attempts" integer NOT NULL DEFAULT 0,
        "errorMessage" text,
        "durationSeconds" integer,
        "summary" text,
        "callSuccessful" boolean,
        "transcript" jsonb,
        "analysis" jsonb,
        "startedAt" timestamptz,
        "completedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_calls" PRIMARY KEY ("id"),
        CONSTRAINT "FK_calls_campaign" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_calls_contact" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_calls_campaign_contact" ON "calls" ("campaign_id", "contact_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_calls_conversationId" ON "calls" ("conversationId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "calls"`);
    await queryRunner.query(`DROP TYPE "calls_status_enum"`);
    await queryRunner.query(`DROP TABLE "campaigns"`);
    await queryRunner.query(`DROP TYPE "campaigns_status_enum"`);
    await queryRunner.query(`DROP INDEX "IDX_contacts_phoneNumber"`);
    await queryRunner.query(`DROP TABLE "contacts"`);
    await queryRunner.query(`DROP TYPE "contacts_consentstatus_enum"`);
  }
}
