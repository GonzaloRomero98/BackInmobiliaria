import { MigrationInterface, QueryRunner } from "typeorm";

// Vista inicial del visor 3D por modelo (camera-orbit y camera-target de model-viewer). NULL = encuadre por defecto.
export class Camara3d1795200000000 implements MigrationInterface {
    name = 'Camara3d1795200000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD "camara_3d" character varying(80)`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD "camara_objetivo" character varying(80)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "modelo_casa" DROP COLUMN "camara_objetivo"`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" DROP COLUMN "camara_3d"`);
    }
}
