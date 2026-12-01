import { MigrationInterface, QueryRunner } from "typeorm";

// Próximo contacto y motivo de descarte de las solicitudes (spec 2026-11-30-seguimiento-ejecutivo-design.md).
// Escrita a mano. Las solicitudes existentes quedan sin próximo contacto y sin descartar.
export class SeguimientoEjecutivo1794800000000 implements MigrationInterface {
    name = 'SeguimientoEjecutivo1794800000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "solicitud" ADD "proximo_contacto" date`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD "descartado_en" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD "motivo_descarte" character varying(20)`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD "motivo_descarte_detalle" character varying(200)`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "CK_solicitud_motivo_descarte" CHECK ("motivo_descarte" IS NULL OR "motivo_descarte" IN ('PRECIO','CREDITO','UBICACION','OTRA_OPCION','NO_RESPONDE','OTRO'))`);
        // La fecha y el motivo van juntos; el detalle solo (y siempre) con OTRO.
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "CK_solicitud_descarte" CHECK (("descartado_en" IS NULL) = ("motivo_descarte" IS NULL))`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "CK_solicitud_motivo_detalle" CHECK (COALESCE("motivo_descarte" = 'OTRO', false) = ("motivo_descarte_detalle" IS NOT NULL))`);
    }

    // Los CHECK se borran junto con sus columnas.
    public async down(queryRunner: QueryRunner): Promise<void> {
        for(const columna of ['motivo_descarte_detalle', 'motivo_descarte', 'descartado_en', 'proximo_contacto']){
            await queryRunner.query(`ALTER TABLE "solicitud" DROP COLUMN "${columna}"`);
        }
    }
}
