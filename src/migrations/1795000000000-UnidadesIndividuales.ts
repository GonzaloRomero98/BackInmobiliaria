import { MigrationInterface, QueryRunner } from "typeorm";

// Unidades individuales por modelo (spec 2026-11-24-unidades-plano-design.md). Escrita a mano.
// Cada reserva activa queda atada a una unidad y el texto libre reserva.lote se reemplaza por unidad.numero.
export class UnidadesIndividuales1795000000000 implements MigrationInterface {
    name = 'UnidadesIndividuales1795000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "unidad" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "numero" character varying(20) NOT NULL, "piso" integer, "creado_en" TIMESTAMP NOT NULL DEFAULT now(), "id_modelo_casa" uuid NOT NULL, "id_proyecto" uuid NOT NULL, CONSTRAINT "PK_unidad" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_unidad_modelo" ON "unidad" ("id_modelo_casa")`);
        // El proyecto se copia del modelo para que el número sea único en todo el loteo.
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_unidad_proyecto_numero" ON "unidad" ("id_proyecto", LOWER("numero"))`);
        await queryRunner.query(`ALTER TABLE "unidad" ADD CONSTRAINT "FK_unidad_modelo" FOREIGN KEY ("id_modelo_casa") REFERENCES "modelo_casa"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "unidad" ADD CONSTRAINT "FK_unidad_proyecto" FOREIGN KEY ("id_proyecto") REFERENCES "proyecto"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "reserva" ADD "id_unidad" uuid`);
        // Las reservas anuladas viejas pueden quedar sin unidad.
        await queryRunner.query(`ALTER TABLE "reserva" ADD CONSTRAINT "FK_reserva_unidad" FOREIGN KEY ("id_unidad") REFERENCES "unidad"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        // La lista es fija a propósito: una migración no debe depender del código.
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_reserva_unidad_activa" ON "reserva" ("id_unidad") WHERE "estado" IN ('RESERVADA','VENDIDA')`);

        await queryRunner.query(`ALTER TABLE "nota_solicitud" ADD "id_solicitud_relacionada" uuid`);
        await queryRunner.query(`ALTER TABLE "nota_solicitud" ADD CONSTRAINT "FK_nota_solicitud_relacionada" FOREIGN KEY ("id_solicitud_relacionada") REFERENCES "solicitud"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        // Una unidad por cada unidad que decía el modelo, numeradas por proyecto siguiendo el orden de creación de los modelos.
        // Ojo: en modelo_casa la columna se llama "creadoEn" (viene de la migración Inicial).
        await queryRunner.query(`INSERT INTO "unidad" ("id_modelo_casa", "id_proyecto", "numero")
            SELECT m."id", m."id_proyecto", ROW_NUMBER() OVER (PARTITION BY m."id_proyecto" ORDER BY m."creadoEn", m."id", serie)::text
            FROM "modelo_casa" m CROSS JOIN LATERAL generate_series(1, m."unidades") AS serie`);

        // Cada reserva activa toma la unidad libre que corresponde a su posición dentro del modelo (por orden de creación).
        await queryRunner.query(`UPDATE "reserva" SET "id_unidad" = libres."id"
            FROM (
                SELECT r."id", s."id_modelo_casa", ROW_NUMBER() OVER (PARTITION BY s."id_modelo_casa" ORDER BY r."creado_en", r."id") AS posicion
                FROM "reserva" r JOIN "solicitud" s ON s."id" = r."id_solicitud"
                WHERE r."estado" IN ('RESERVADA','VENDIDA')
            ) activas
            JOIN (
                SELECT u."id", u."id_modelo_casa", ROW_NUMBER() OVER (PARTITION BY u."id_modelo_casa" ORDER BY u."numero"::int) AS posicion
                FROM "unidad" u
            ) libres ON libres."id_modelo_casa" = activas."id_modelo_casa" AND libres."posicion" = activas."posicion"
            WHERE "reserva"."id" = activas."id"`);

        // Un modelo con más reservas activas que unidades (datos alterados a mano) deja reservas sin unidad: se avisa en vez de seguir.
        const sinUnidad = await queryRunner.query(`SELECT count(*)::int AS total FROM "reserva" WHERE "estado" IN ('RESERVADA','VENDIDA') AND "id_unidad" IS NULL`);
        if(sinUnidad[0].total > 0){
            throw new Error(`${sinUnidad[0].total} reserva(s) activa(s) quedaron sin unidad porque su modelo tiene más reservas activas que unidades. `
                + `Corrige las unidades del modelo antes de migrar.`);
        }

        // El lote que anotó el ejecutivo se perdería con el DROP: queda como nota en la solicitud para revisarlo.
        await queryRunner.query(`INSERT INTO "nota_solicitud" ("texto", "id_solicitud")
            SELECT 'Lote anotado antes del plano: ' || trim(r."lote") || '. Unidad asignada: ' || u."numero" || '. Revisar y renumerar si no coinciden.', r."id_solicitud"
            FROM "reserva" r JOIN "unidad" u ON u."id" = r."id_unidad"
            WHERE r."estado" IN ('RESERVADA','VENDIDA') AND coalesce(trim(r."lote"),'') <> ''`);

        await queryRunner.query(`ALTER TABLE "reserva" DROP COLUMN "lote"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "reserva" ADD "lote" character varying(50)`);
        await queryRunner.query(`UPDATE "reserva" SET "lote" = u."numero" FROM "unidad" u WHERE u."id" = "reserva"."id_unidad"`);

        // El índice y la FK se borran con su columna.
        await queryRunner.query(`ALTER TABLE "nota_solicitud" DROP COLUMN "id_solicitud_relacionada"`);
        await queryRunner.query(`ALTER TABLE "reserva" DROP COLUMN "id_unidad"`);
        await queryRunner.query(`DROP TABLE "unidad"`);
    }
}
