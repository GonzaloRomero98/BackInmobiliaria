import { MigrationInterface, QueryRunner } from "typeorm";

// Arriendo de casas devueltas por no pago (spec 2026-12-09-arriendo-casas-devueltas-design.md). Escrita a mano.
// Las listas de estados son fijas a propósito: una migración no debe depender del código.
export class ArriendoUnidades1795100000000 implements MigrationInterface {
    name = 'ArriendoUnidades1795100000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "reserva" DROP CONSTRAINT "CK_reserva_estado"`);
        await queryRunner.query(`ALTER TABLE "reserva" ADD CONSTRAINT "CK_reserva_estado" CHECK ("estado" IN ('RESERVADA','VENDIDA','ANULADA','ARRENDADA','TERMINADA','DEVUELTA'))`);

        await queryRunner.query(`ALTER TABLE "solicitud" DROP CONSTRAINT "CK_solicitud_motivo_descarte"`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "CK_solicitud_motivo_descarte" CHECK ("motivo_descarte" IS NULL OR "motivo_descarte" IN ('PRECIO','CREDITO','UBICACION','OTRA_OPCION','NO_RESPONDE','OTRO','DEVUELTA'))`);

        // arriendo NULL = la unidad no está en arriendo. La renta es en pesos y va siempre junto con el estado.
        await queryRunner.query(`ALTER TABLE "unidad" ADD "arriendo" character varying(12)`);
        await queryRunner.query(`ALTER TABLE "unidad" ADD "renta" integer`);
        await queryRunner.query(`ALTER TABLE "unidad" ADD CONSTRAINT "CK_unidad_arriendo_estado" CHECK ("arriendo" IN ('DISPONIBLE','ARRENDADA'))`);
        await queryRunner.query(`ALTER TABLE "unidad" ADD CONSTRAINT "CK_unidad_arriendo" CHECK (("arriendo" IS NULL) = ("renta" IS NULL) AND ("renta" IS NULL OR "renta" > 0))`);

        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD "unidades_arriendo" integer NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" ADD CONSTRAINT "CK_modelo_unidades_arriendo" CHECK ("unidades_arriendo" >= 0)`);

        // La casa por la que pregunta la solicitud, para solicitudes de arriendo de una casa concreta.
        await queryRunner.query(`ALTER TABLE "solicitud" ADD "id_unidad" uuid`);
        await queryRunner.query(`CREATE INDEX "IDX_solicitud_unidad" ON "solicitud" ("id_unidad")`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "FK_solicitud_unidad" FOREIGN KEY ("id_unidad") REFERENCES "unidad"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Antes de volver a las listas viejas, los datos nuevos pasan a valores que ellas aceptan.
        // La devuelta pasa a ANULADA y no a VENDIDA: la unidad ya pudo volver a reservarse o venderse (chocaría con
        // UQ_reserva_unidad_activa) y la devolución ya descontó la venta de unidades_vendidas.
        await queryRunner.query(`UPDATE "reserva" SET "estado" = 'ANULADA' WHERE "estado" = 'DEVUELTA'`);
        await queryRunner.query(`UPDATE "solicitud" SET "motivo_descarte" = 'OTRO', "motivo_descarte_detalle" = 'Devuelta por no pago' WHERE "motivo_descarte" = 'DEVUELTA'`);

        // El índice y la FK se borran con su columna.
        await queryRunner.query(`ALTER TABLE "solicitud" DROP COLUMN "id_unidad"`);
        await queryRunner.query(`ALTER TABLE "modelo_casa" DROP COLUMN "unidades_arriendo"`);
        await queryRunner.query(`ALTER TABLE "unidad" DROP COLUMN "renta"`);
        await queryRunner.query(`ALTER TABLE "unidad" DROP COLUMN "arriendo"`);

        await queryRunner.query(`ALTER TABLE "solicitud" DROP CONSTRAINT "CK_solicitud_motivo_descarte"`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "CK_solicitud_motivo_descarte" CHECK ("motivo_descarte" IS NULL OR "motivo_descarte" IN ('PRECIO','CREDITO','UBICACION','OTRA_OPCION','NO_RESPONDE','OTRO'))`);
        await queryRunner.query(`ALTER TABLE "reserva" DROP CONSTRAINT "CK_reserva_estado"`);
        await queryRunner.query(`ALTER TABLE "reserva" ADD CONSTRAINT "CK_reserva_estado" CHECK ("estado" IN ('RESERVADA','VENDIDA','ANULADA','ARRENDADA','TERMINADA'))`);
    }
}
