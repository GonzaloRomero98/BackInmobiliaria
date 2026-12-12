import { MigrationInterface, QueryRunner } from "typeorm";

// Beneficios estructurados de un modelo en venta, como los muestran las inmobiliarias: descuento, pie en cuotas y
// préstamo para el pie. NULL = sin ese beneficio. El bono sigue como texto libre.
export class BeneficiosModelo1795300000000 implements MigrationInterface {
    name = 'BeneficiosModelo1795300000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD "descuento_pct" numeric(4,2)`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD "pie_cuotas" smallint`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD "prestamo_pie_pct" numeric(4,2)`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD CONSTRAINT "CK_modelo_descuento" CHECK ("descuento_pct" > 0 AND "descuento_pct" <= 30)`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD CONSTRAINT "CK_modelo_pie_cuotas" CHECK ("pie_cuotas" BETWEEN 1 AND 60)`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD CONSTRAINT "CK_modelo_prestamo_pie" CHECK ("prestamo_pie_pct" > 0 AND "prestamo_pie_pct" <= 30)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Los CHECK se borran con sus columnas.
        await queryRunner.query(`ALTER TABLE "modelo_casa" DROP COLUMN "prestamo_pie_pct"`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" DROP COLUMN "pie_cuotas"`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" DROP COLUMN "descuento_pct"`);
    }
}
