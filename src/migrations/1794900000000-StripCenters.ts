import { MigrationInterface, QueryRunner } from "typeorm";

// Strip centers y sus locales en arriendo (spec 2026-11-30-strip-centers-design.md). Escrita a mano.
// Incluye las columnas de solicitud para consultar por un local, aunque el código las use desde el incremento 3.
export class StripCenters1794900000000 implements MigrationInterface {
    name = 'StripCenters1794900000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "proyecto" ADD "es_strip_center" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "proyecto" ADD "plano_url" character varying`);
        await queryRunner.query(`ALTER TABLE "proyecto" ADD CONSTRAINT "CK_proyecto_tipo" CHECK (NOT ("de_particular" AND "es_strip_center"))`);

        await queryRunner.query(`CREATE TABLE "local" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "numero" character varying(10) NOT NULL, "superficie" numeric(8,2) NOT NULL, "renta" numeric(12,4) NOT NULL, "moneda" character varying(3) NOT NULL, "estado" character varying(20) NOT NULL DEFAULT 'DISPONIBLE', "creado_en" TIMESTAMP NOT NULL DEFAULT now(), "id_proyecto" uuid NOT NULL, CONSTRAINT "PK_local" PRIMARY KEY ("id"), `
            + `CONSTRAINT "CK_local_superficie" CHECK ("superficie" > 0), `
            + `CONSTRAINT "CK_local_renta" CHECK ("renta" > 0), `
            + `CONSTRAINT "CK_local_moneda" CHECK ("moneda" IN ('UF','CLP')), `
            + `CONSTRAINT "CK_local_estado" CHECK ("estado" IN ('DISPONIBLE','ARRENDADO')))`);
        await queryRunner.query(`CREATE INDEX "IDX_local_proyecto" ON "local" ("id_proyecto")`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_local_proyecto_numero" ON "local" ("id_proyecto", LOWER("numero"))`);
        await queryRunner.query(`ALTER TABLE "local" ADD CONSTRAINT "FK_local_proyecto" FOREIGN KEY ("id_proyecto") REFERENCES "proyecto"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        // Una solicitud es por un modelo o por un local, nunca por los dos ni por ninguno.
        await queryRunner.query(`ALTER TABLE "solicitud" ALTER COLUMN "id_modelo_casa" DROP NOT NULL`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD "id_local" uuid`);
        await queryRunner.query(`CREATE INDEX "IDX_solicitud_local" ON "solicitud" ("id_local")`);
        // NO ACTION, igual que el modelo: un local con consultas no se borra.
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "FK_solicitud_local" FOREIGN KEY ("id_local") REFERENCES "local"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "solicitud" ADD CONSTRAINT "CK_solicitud_destino" CHECK (num_nonnulls("id_modelo_casa", "id_local") = 1)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Como en Arriendo: se avisa qué impide revertir en vez de borrar datos.
        const bloqueos = [
            {motivo:'solicitudes por un local', consulta:`SELECT count(*)::int AS total FROM "solicitud" WHERE "id_local" IS NOT NULL`},
            {motivo:'strip centers', consulta:`SELECT count(*)::int AS total FROM "proyecto" WHERE "es_strip_center"`},
        ];
        for(const {motivo, consulta} of bloqueos){
            const [{total}] = await queryRunner.query(consulta);
            if(total > 0){
                throw new Error(`No se puede revertir StripCenters: hay ${total} ${motivo}. Para verlos: ${consulta.replace('count(*)::int AS total', '*')}`);
            }
        }

        // El índice y la FK se borran con su columna.
        await queryRunner.query(`ALTER TABLE "solicitud" DROP CONSTRAINT "CK_solicitud_destino"`);
        await queryRunner.query(`ALTER TABLE "solicitud" DROP COLUMN "id_local"`);
        await queryRunner.query(`ALTER TABLE "solicitud" ALTER COLUMN "id_modelo_casa" SET NOT NULL`);
        await queryRunner.query(`DROP TABLE "local"`);
        await queryRunner.query(`ALTER TABLE "proyecto" DROP CONSTRAINT "CK_proyecto_tipo"`);
        await queryRunner.query(`ALTER TABLE "proyecto" DROP COLUMN "plano_url"`);
        await queryRunner.query(`ALTER TABLE "proyecto" DROP COLUMN "es_strip_center"`);
    }
}
