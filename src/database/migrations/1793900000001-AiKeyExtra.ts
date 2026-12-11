import { MigrationInterface, QueryRunner } from 'typeorm';

export class AiKeyExtra1793900000001 implements MigrationInterface {
  name = 'AiKeyExtra1793900000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_keys" ADD COLUMN "extra" varchar(200)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_keys" DROP COLUMN "extra"`);
  }
}
