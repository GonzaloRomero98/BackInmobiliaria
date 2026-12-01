import { MigrationInterface, QueryRunner } from "typeorm";

// Arriendo de casas de propietarios verificados (spec 2026-11-26-arriendo-design.md). Todo el esquema va aquí,
// aunque el código lo use por incrementos: rol PROPIETARIO, datos de su cuenta, proyecto particular,
// publicación, estados de reserva de arriendo y la evaluación/contrato.
export class Arriendo1794700000000 implements MigrationInterface {
    name = 'Arriendo1794700000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // La semilla también lo crea, pero el despliegue no depende de correrla.
        await queryRunner.query(`INSERT INTO "rol" ("nombre") SELECT 'PROPIETARIO' WHERE NOT EXISTS (SELECT 1 FROM "rol" WHERE "nombre" = 'PROPIETARIO')`);

        await queryRunner.query(`ALTER TABLE "usuario" ADD "rut" character varying(12)`);
        await queryRunner.query(`ALTER TABLE "usuario" ADD "celular" character varying(20)`);
        await queryRunner.query(`ALTER TABLE "usuario" ADD "consentimiento_en" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "usuario" ADD "correo_confirmado_en" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "usuario" ADD "token_confirmacion" character varying(64)`);
        await queryRunner.query(`ALTER TABLE "usuario" ADD "token_confirmacion_vence" TIMESTAMP WITH TIME ZONE`);
        // Las cuentas que ya existen las creó el admin: quedan confirmadas.
        await queryRunner.query(`UPDATE "usuario" SET "correo_confirmado_en" = "creadoEn"`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_usuario_rut" ON "usuario" ("rut") WHERE "rut" IS NOT NULL`);

        await queryRunner.query(`ALTER TABLE "proyecto" ADD "de_particular" boolean NOT NULL DEFAULT false`);

        await queryRunner.query(`CREATE TABLE "publicacion_arriendo" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "folio" SERIAL NOT NULL, "estado" character varying(20) NOT NULL DEFAULT 'BORRADOR', "motivo" character varying(500), "estado_cambiado_en" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "direccion" character varying(200) NOT NULL, "amoblada" boolean NOT NULL DEFAULT false, "garantia_meses" smallint NOT NULL DEFAULT 1, "dominio_key" character varying(80), "dominio_emitido" date, "dominio_rut" character varying(12), "gravamenes_key" character varying(80), "gravamenes_emitido" date, "mandato_version" character varying(20), "mandato_aceptado_en" TIMESTAMP WITH TIME ZONE, "revision" jsonb, "creado_en" TIMESTAMP NOT NULL DEFAULT now(), "actualizado_en" TIMESTAMP NOT NULL DEFAULT now(), "id_modelo_casa" uuid NOT NULL, "id_propietario" uuid NOT NULL, CONSTRAINT "PK_publicacion_arriendo" PRIMARY KEY ("id"), `
            + `CONSTRAINT "CK_publicacion_arriendo_estado" CHECK ("estado" IN ('BORRADOR','EN_REVISION','PUBLICADA','PAUSADA','RECHAZADA','ARRENDADA','RETIRADA')), `
            + `CONSTRAINT "CK_publicacion_arriendo_garantia" CHECK ("garantia_meses" BETWEEN 0 AND 3))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_publicacion_arriendo_folio" ON "publicacion_arriendo" ("folio")`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_publicacion_arriendo_modelo" ON "publicacion_arriendo" ("id_modelo_casa")`);
        await queryRunner.query(`CREATE INDEX "IDX_publicacion_arriendo_propietario" ON "publicacion_arriendo" ("id_propietario")`);
        await queryRunner.query(`ALTER TABLE "publicacion_arriendo" ADD CONSTRAINT "FK_publicacion_arriendo_modelo" FOREIGN KEY ("id_modelo_casa") REFERENCES "modelo_casa"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "publicacion_arriendo" ADD CONSTRAINT "FK_publicacion_arriendo_propietario" FOREIGN KEY ("id_propietario") REFERENCES "usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "reserva" DROP CONSTRAINT "CK_reserva_estado"`);
        await queryRunner.query(`ALTER TABLE "reserva" ADD CONSTRAINT "CK_reserva_estado" CHECK ("estado" IN ('RESERVADA','VENDIDA','ANULADA','ARRENDADA','TERMINADA'))`);

        await queryRunner.query(`CREATE TABLE "arriendo" ("id_reserva" uuid NOT NULL, "consentimiento_en" TIMESTAMP WITH TIME ZONE NOT NULL, "evaluacion" character varying(10) NOT NULL, "evaluacion_respuestas" jsonb, "evaluado_en" TIMESTAMP WITH TIME ZONE NOT NULL, "fecha_firma" date, "notaria" character varying(150), "fecha_inicio" date, "fecha_termino" date, "renta" numeric(12,4), "moneda" character varying(3), "reajuste" character varying(3), "reajuste_cada_meses" smallint, "garantia_meses" smallint, "comision_pct" numeric(5,2), "iva_pct" numeric(5,2), "terminado_en" date, CONSTRAINT "PK_arriendo" PRIMARY KEY ("id_reserva"), `
            + `CONSTRAINT "CK_arriendo_evaluacion" CHECK ("evaluacion" IN ('APROBADA','RECHAZADA')), `
            + `CONSTRAINT "CK_arriendo_moneda" CHECK ("moneda" IS NULL OR "moneda" IN ('CLP','UF')), `
            + `CONSTRAINT "CK_arriendo_reajuste" CHECK ("reajuste" IS NULL OR "reajuste" IN ('IPC','UF')), `
            + `CONSTRAINT "CK_arriendo_reajuste_cada_meses" CHECK ("reajuste_cada_meses" IS NULL OR "reajuste_cada_meses" BETWEEN 1 AND 12))`);
        await queryRunner.query(`ALTER TABLE "arriendo" ADD CONSTRAINT "FK_arriendo_reserva" FOREIGN KEY ("id_reserva") REFERENCES "reserva"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Como en RestriccionesEIndices: se avisa qué impide revertir en vez de borrar datos de arriendo.
        const bloqueos = [
            {motivo:'reservas ARRENDADA o TERMINADA', consulta:`SELECT count(*)::int AS total FROM "reserva" WHERE "estado" IN ('ARRENDADA','TERMINADA')`},
            {motivo:'evaluaciones o contratos de arriendo', consulta:`SELECT count(*)::int AS total FROM "arriendo"`},
            {motivo:'usuarios PROPIETARIO', consulta:`SELECT count(*)::int AS total FROM "usuario" u JOIN "rol" r ON r."id" = u."id_rol" WHERE r."nombre" = 'PROPIETARIO'`},
            {motivo:'proyectos de particulares', consulta:`SELECT count(*)::int AS total FROM "proyecto" WHERE "de_particular"`},
        ];
        for(const {motivo, consulta} of bloqueos){
            const [{total}] = await queryRunner.query(consulta);
            if(total > 0){
                throw new Error(`No se puede revertir Arriendo: hay ${total} ${motivo}. Para verlos: ${consulta.replace('count(*)::int AS total', '*')}`);
            }
        }

        await queryRunner.query(`DROP TABLE "arriendo"`);
        await queryRunner.query(`ALTER TABLE "reserva" DROP CONSTRAINT "CK_reserva_estado"`);
        await queryRunner.query(`ALTER TABLE "reserva" ADD CONSTRAINT "CK_reserva_estado" CHECK ("estado" IN ('RESERVADA','VENDIDA','ANULADA'))`);
        await queryRunner.query(`DROP TABLE "publicacion_arriendo"`);
        await queryRunner.query(`ALTER TABLE "proyecto" DROP COLUMN "de_particular"`);
        await queryRunner.query(`DROP INDEX "UQ_usuario_rut"`);
        for(const columna of ['token_confirmacion_vence', 'token_confirmacion', 'correo_confirmado_en', 'consentimiento_en', 'celular', 'rut']){
            await queryRunner.query(`ALTER TABLE "usuario" DROP COLUMN "${columna}"`);
        }
        await queryRunner.query(`DELETE FROM "rol" WHERE "nombre" = 'PROPIETARIO'`);
    }
}
