import { MigrationInterface, QueryRunner } from "typeorm";

export class InitSchema1793625437667 implements MigrationInterface {
    name = 'InitSchema1793625437667'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "users" ("id" varchar PRIMARY KEY NOT NULL, "email" varchar(255) NOT NULL, "name" varchar(150), "passwordHash" varchar(255) NOT NULL, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"))`);
        await queryRunner.query(`CREATE TABLE "contacts" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "name" varchar(150), "phoneNumber" varchar(20) NOT NULL, "consentStatus" varchar CHECK( "consentStatus" IN ('unknown','granted','revoked') ) NOT NULL DEFAULT ('unknown'), "doNotCall" boolean NOT NULL DEFAULT (0), "metadata" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_2932e0a7dc131d890089204c1a" ON "contacts" ("user_id", "phoneNumber") `);
        await queryRunner.query(`CREATE TABLE "campaigns" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "name" varchar(150) NOT NULL, "agentId" varchar(100) NOT NULL, "agentPhoneNumberId" varchar(100), "firstMessageTemplate" text, "status" varchar CHECK( "status" IN ('draft','running','paused','completed') ) NOT NULL DEFAULT ('draft'), "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`);
        await queryRunner.query(`CREATE TABLE "calls" ("id" varchar PRIMARY KEY NOT NULL, "campaign_id" varchar NOT NULL, "contact_id" varchar NOT NULL, "conversationId" varchar(100), "providerCallId" varchar(100), "status" varchar CHECK( "status" IN ('queued','dispatching','initiated','in_progress','completed','failed','no_answer','skipped') ) NOT NULL DEFAULT ('queued'), "attempts" integer NOT NULL DEFAULT (0), "errorMessage" text, "durationSeconds" integer, "summary" text, "callSuccessful" boolean, "transcript" text, "analysis" text, "startedAt" datetime, "completedAt" datetime, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`);
        await queryRunner.query(`CREATE INDEX "IDX_dd1d1f39486b2f8c3255f0eba9" ON "calls" ("conversationId") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_24227591a4c9924b9dc4f0efec" ON "calls" ("campaign_id", "contact_id") `);
        await queryRunner.query(`DROP INDEX "IDX_2932e0a7dc131d890089204c1a"`);
        await queryRunner.query(`CREATE TABLE "temporary_contacts" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "name" varchar(150), "phoneNumber" varchar(20) NOT NULL, "consentStatus" varchar CHECK( "consentStatus" IN ('unknown','granted','revoked') ) NOT NULL DEFAULT ('unknown'), "doNotCall" boolean NOT NULL DEFAULT (0), "metadata" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "FK_af0a71ac1879b584f255c49c99a" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`);
        await queryRunner.query(`INSERT INTO "temporary_contacts"("id", "user_id", "name", "phoneNumber", "consentStatus", "doNotCall", "metadata", "createdAt", "updatedAt") SELECT "id", "user_id", "name", "phoneNumber", "consentStatus", "doNotCall", "metadata", "createdAt", "updatedAt" FROM "contacts"`);
        await queryRunner.query(`DROP TABLE "contacts"`);
        await queryRunner.query(`ALTER TABLE "temporary_contacts" RENAME TO "contacts"`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_2932e0a7dc131d890089204c1a" ON "contacts" ("user_id", "phoneNumber") `);
        await queryRunner.query(`CREATE TABLE "temporary_campaigns" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "name" varchar(150) NOT NULL, "agentId" varchar(100) NOT NULL, "agentPhoneNumberId" varchar(100), "firstMessageTemplate" text, "status" varchar CHECK( "status" IN ('draft','running','paused','completed') ) NOT NULL DEFAULT ('draft'), "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "FK_45455b21195721407322ddce007" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`);
        await queryRunner.query(`INSERT INTO "temporary_campaigns"("id", "user_id", "name", "agentId", "agentPhoneNumberId", "firstMessageTemplate", "status", "createdAt", "updatedAt") SELECT "id", "user_id", "name", "agentId", "agentPhoneNumberId", "firstMessageTemplate", "status", "createdAt", "updatedAt" FROM "campaigns"`);
        await queryRunner.query(`DROP TABLE "campaigns"`);
        await queryRunner.query(`ALTER TABLE "temporary_campaigns" RENAME TO "campaigns"`);
        await queryRunner.query(`DROP INDEX "IDX_dd1d1f39486b2f8c3255f0eba9"`);
        await queryRunner.query(`DROP INDEX "IDX_24227591a4c9924b9dc4f0efec"`);
        await queryRunner.query(`CREATE TABLE "temporary_calls" ("id" varchar PRIMARY KEY NOT NULL, "campaign_id" varchar NOT NULL, "contact_id" varchar NOT NULL, "conversationId" varchar(100), "providerCallId" varchar(100), "status" varchar CHECK( "status" IN ('queued','dispatching','initiated','in_progress','completed','failed','no_answer','skipped') ) NOT NULL DEFAULT ('queued'), "attempts" integer NOT NULL DEFAULT (0), "errorMessage" text, "durationSeconds" integer, "summary" text, "callSuccessful" boolean, "transcript" text, "analysis" text, "startedAt" datetime, "completedAt" datetime, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "FK_8dbbab76a8a4a039716c07c85cd" FOREIGN KEY ("campaign_id") REFERENCES "campaigns" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, CONSTRAINT "FK_167960acbda6d6c9ac20b4f0080" FOREIGN KEY ("contact_id") REFERENCES "contacts" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`);
        await queryRunner.query(`INSERT INTO "temporary_calls"("id", "campaign_id", "contact_id", "conversationId", "providerCallId", "status", "attempts", "errorMessage", "durationSeconds", "summary", "callSuccessful", "transcript", "analysis", "startedAt", "completedAt", "createdAt", "updatedAt") SELECT "id", "campaign_id", "contact_id", "conversationId", "providerCallId", "status", "attempts", "errorMessage", "durationSeconds", "summary", "callSuccessful", "transcript", "analysis", "startedAt", "completedAt", "createdAt", "updatedAt" FROM "calls"`);
        await queryRunner.query(`DROP TABLE "calls"`);
        await queryRunner.query(`ALTER TABLE "temporary_calls" RENAME TO "calls"`);
        await queryRunner.query(`CREATE INDEX "IDX_dd1d1f39486b2f8c3255f0eba9" ON "calls" ("conversationId") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_24227591a4c9924b9dc4f0efec" ON "calls" ("campaign_id", "contact_id") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "IDX_24227591a4c9924b9dc4f0efec"`);
        await queryRunner.query(`DROP INDEX "IDX_dd1d1f39486b2f8c3255f0eba9"`);
        await queryRunner.query(`ALTER TABLE "calls" RENAME TO "temporary_calls"`);
        await queryRunner.query(`CREATE TABLE "calls" ("id" varchar PRIMARY KEY NOT NULL, "campaign_id" varchar NOT NULL, "contact_id" varchar NOT NULL, "conversationId" varchar(100), "providerCallId" varchar(100), "status" varchar CHECK( "status" IN ('queued','dispatching','initiated','in_progress','completed','failed','no_answer','skipped') ) NOT NULL DEFAULT ('queued'), "attempts" integer NOT NULL DEFAULT (0), "errorMessage" text, "durationSeconds" integer, "summary" text, "callSuccessful" boolean, "transcript" text, "analysis" text, "startedAt" datetime, "completedAt" datetime, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`);
        await queryRunner.query(`INSERT INTO "calls"("id", "campaign_id", "contact_id", "conversationId", "providerCallId", "status", "attempts", "errorMessage", "durationSeconds", "summary", "callSuccessful", "transcript", "analysis", "startedAt", "completedAt", "createdAt", "updatedAt") SELECT "id", "campaign_id", "contact_id", "conversationId", "providerCallId", "status", "attempts", "errorMessage", "durationSeconds", "summary", "callSuccessful", "transcript", "analysis", "startedAt", "completedAt", "createdAt", "updatedAt" FROM "temporary_calls"`);
        await queryRunner.query(`DROP TABLE "temporary_calls"`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_24227591a4c9924b9dc4f0efec" ON "calls" ("campaign_id", "contact_id") `);
        await queryRunner.query(`CREATE INDEX "IDX_dd1d1f39486b2f8c3255f0eba9" ON "calls" ("conversationId") `);
        await queryRunner.query(`ALTER TABLE "campaigns" RENAME TO "temporary_campaigns"`);
        await queryRunner.query(`CREATE TABLE "campaigns" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "name" varchar(150) NOT NULL, "agentId" varchar(100) NOT NULL, "agentPhoneNumberId" varchar(100), "firstMessageTemplate" text, "status" varchar CHECK( "status" IN ('draft','running','paused','completed') ) NOT NULL DEFAULT ('draft'), "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`);
        await queryRunner.query(`INSERT INTO "campaigns"("id", "user_id", "name", "agentId", "agentPhoneNumberId", "firstMessageTemplate", "status", "createdAt", "updatedAt") SELECT "id", "user_id", "name", "agentId", "agentPhoneNumberId", "firstMessageTemplate", "status", "createdAt", "updatedAt" FROM "temporary_campaigns"`);
        await queryRunner.query(`DROP TABLE "temporary_campaigns"`);
        await queryRunner.query(`DROP INDEX "IDX_2932e0a7dc131d890089204c1a"`);
        await queryRunner.query(`ALTER TABLE "contacts" RENAME TO "temporary_contacts"`);
        await queryRunner.query(`CREATE TABLE "contacts" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "name" varchar(150), "phoneNumber" varchar(20) NOT NULL, "consentStatus" varchar CHECK( "consentStatus" IN ('unknown','granted','revoked') ) NOT NULL DEFAULT ('unknown'), "doNotCall" boolean NOT NULL DEFAULT (0), "metadata" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`);
        await queryRunner.query(`INSERT INTO "contacts"("id", "user_id", "name", "phoneNumber", "consentStatus", "doNotCall", "metadata", "createdAt", "updatedAt") SELECT "id", "user_id", "name", "phoneNumber", "consentStatus", "doNotCall", "metadata", "createdAt", "updatedAt" FROM "temporary_contacts"`);
        await queryRunner.query(`DROP TABLE "temporary_contacts"`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_2932e0a7dc131d890089204c1a" ON "contacts" ("user_id", "phoneNumber") `);
        await queryRunner.query(`DROP INDEX "IDX_24227591a4c9924b9dc4f0efec"`);
        await queryRunner.query(`DROP INDEX "IDX_dd1d1f39486b2f8c3255f0eba9"`);
        await queryRunner.query(`DROP TABLE "calls"`);
        await queryRunner.query(`DROP TABLE "campaigns"`);
        await queryRunner.query(`DROP INDEX "IDX_2932e0a7dc131d890089204c1a"`);
        await queryRunner.query(`DROP TABLE "contacts"`);
        await queryRunner.query(`DROP TABLE "users"`);
    }

}
