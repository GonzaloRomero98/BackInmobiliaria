import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { Reserva } from "../../reserva/entities/reserva.entity";
import { decimalANumero } from "../../../database/transformadores";

// Evaluación del arrendatario y datos del contrato firmado ante notario, 1:1 con una reserva de un modelo ARRIENDO.
// Las respuestas son sí/no (sin montos ni archivos) y se borran al anular o terminar.
// Los CHECK repiten los de la migración Arriendo para que migration:generate no los quiera borrar.
@Check('CK_arriendo_evaluacion', `"evaluacion" IN ('APROBADA','RECHAZADA')`)
@Check('CK_arriendo_moneda', `"moneda" IS NULL OR "moneda" IN ('CLP','UF')`)
@Check('CK_arriendo_reajuste', `"reajuste" IS NULL OR "reajuste" IN ('IPC','UF')`)
@Check('CK_arriendo_reajuste_cada_meses', `"reajuste_cada_meses" IS NULL OR "reajuste_cada_meses" BETWEEN 1 AND 12`)
@Entity('arriendo')
export class Arriendo{
    @PrimaryColumn({name:'id_reserva', type:'uuid', primaryKeyConstraintName:'PK_arriendo'})
    idReserva:string;

    // ManyToOne sobre la llave primaria: la PK ya asegura el 1:1 sin una restricción UNIQUE extra.
    @ManyToOne(()=> Reserva, {nullable:false, onDelete:'CASCADE'})
    @JoinColumn({name:'id_reserva', foreignKeyConstraintName:'FK_arriendo_reserva'})
    reserva:Reserva;

    @Column({name:'consentimiento_en', type:'timestamptz'})
    consentimientoEn:Date;

    @Column({type:'varchar', length:10})
    evaluacion:string;

    @Column({name:'evaluacion_respuestas', type:'jsonb', nullable:true})
    evaluacionRespuestas:{identidad:boolean, ingresos:boolean, morosidad:boolean, aval:boolean} | null;

    @Column({name:'evaluado_en', type:'timestamptz'})
    evaluadoEn:Date;

    // pg entrega las columnas date como texto 'YYYY-MM-DD'.
    @Column({name:'fecha_firma', type:'date', nullable:true})
    fechaFirma:string | null;

    @Column({type:'varchar', length:150, nullable:true})
    notaria:string | null;

    @Column({name:'fecha_inicio', type:'date', nullable:true})
    fechaInicio:string | null;

    @Column({name:'fecha_termino', type:'date', nullable:true})
    fechaTermino:string | null;

    @Column({type:'decimal', precision:12, scale:4, nullable:true, transformer:decimalANumero})
    renta:number | null;

    @Column({type:'varchar', length:3, nullable:true})
    moneda:string | null;

    @Column({type:'varchar', length:3, nullable:true})
    reajuste:string | null;

    @Column({name:'reajuste_cada_meses', type:'smallint', nullable:true})
    reajusteCadaMeses:number | null;

    @Column({name:'garantia_meses', type:'smallint', nullable:true})
    garantiaMeses:number | null;

    @Column({name:'comision_pct', type:'decimal', precision:5, scale:2, nullable:true, transformer:decimalANumero})
    comisionPct:number | null;

    @Column({name:'iva_pct', type:'decimal', precision:5, scale:2, nullable:true, transformer:decimalANumero})
    ivaPct:number | null;

    @Column({name:'terminado_en', type:'date', nullable:true})
    terminadoEn:string | null;
}
