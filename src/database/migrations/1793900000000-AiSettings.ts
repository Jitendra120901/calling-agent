import { MigrationInterface, QueryRunner } from 'typeorm';

export class AiSettings1793900000000 implements MigrationInterface {
  name = 'AiSettings1793900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "ai_keys" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "provider" varchar(20) NOT NULL, "encryptedKey" text NOT NULL, "keyHint" varchar(8) NOT NULL, "verifiedAt" datetime, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "FK_ai_keys_user" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_ai_keys_user_provider" ON "ai_keys" ("user_id", "provider")`);
    await queryRunner.query(
      `CREATE TABLE "ai_settings" ("id" varchar PRIMARY KEY NOT NULL, "user_id" varchar NOT NULL, "activeProvider" varchar(20), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "FK_ai_settings_user" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_ai_settings_user" ON "ai_settings" ("user_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_ai_settings_user"`);
    await queryRunner.query(`DROP TABLE "ai_settings"`);
    await queryRunner.query(`DROP INDEX "IDX_ai_keys_user_provider"`);
    await queryRunner.query(`DROP TABLE "ai_keys"`);
  }
}
