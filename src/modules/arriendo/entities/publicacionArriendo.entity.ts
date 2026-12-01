import { Check, Column, CreateDateColumn, Entity, Generated, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { ModeloCasa } from "../../modeloCasa/entities/modeloCasa.entity";
import { Usuario } from "../../usuario/entities/usuario.entity";

// Casa de un propietario publicada en arriendo (1:1 con su modelo). La dirección exacta vive solo aquí:
// el proyecto particular la deja en null para que ninguna respuesta pública la exponga.
// Los CHECK repiten los de la migración Arriendo para que migration:generate no los quiera borrar.
@Check('CK_publicacion_arriendo_estado', `"estado" IN ('BORRADOR','EN_REVISION','PUBLICADA','PAUSADA','RECHAZADA','ARRENDADA','RETIRADA')`)
@Check('CK_publicacion_arriendo_garantia', `"garantia_meses" BETWEEN 0 AND 3`)
@Entity('publicacion_arriendo')
export class PublicacionArriendo{
    @PrimaryGeneratedColumn('uuid', {primaryKeyConstraintName:'PK_publicacion_arriendo'})
    id:string;

    @Index('UQ_publicacion_arriendo_folio', {unique:true})
    @Column()
    @Generated('increment')
    folio:number;

    // ManyToOne con índice único en vez de OneToOne, para que la restricción tenga el nombre de la migración.
    @Index('UQ_publicacion_arriendo_modelo', {unique:true})
    @ManyToOne(()=> ModeloCasa, {nullable:false, onDelete:'CASCADE'})
    @JoinColumn({name:'id_modelo_casa', foreignKeyConstraintName:'FK_publicacion_arriendo_modelo'})
    modeloCasa:ModeloCasa;

    @Index('IDX_publicacion_arriendo_propietario')
    @ManyToOne(()=> Usuario, {nullable:false, onDelete:'NO ACTION'})
    @JoinColumn({name:'id_propietario', foreignKeyConstraintName:'FK_publicacion_arriendo_propietario'})
    propietario:Usuario;

    @Column({type:'varchar', length:20, default:'BORRADOR'})
    estado:string;

    @Column({type:'varchar', length:500, nullable:true})
    motivo:string | null;

    @Column({name:'estado_cambiado_en', type:'timestamptz', default:() => 'now()'})
    estadoCambiadoEn:Date;

    @Column({type:'varchar', length:200})
    direccion:string;

    @Column({default:false})
    amoblada:boolean;

    @Column({name:'garantia_meses', type:'smallint', default:1})
    garantiaMeses:number;

    // Keys de S3 (documentosArriendo/<uuid>.pdf), nunca URLs.
    @Column({name:'dominio_key', type:'varchar', length:80, nullable:true})
    dominioKey:string | null;

    // pg entrega las columnas date como texto 'YYYY-MM-DD'.
    @Column({name:'dominio_emitido', type:'date', nullable:true})
    dominioEmitido:string | null;

    @Column({name:'dominio_rut', type:'varchar', length:12, nullable:true})
    dominioRut:string | null;

    @Column({name:'gravamenes_key', type:'varchar', length:80, nullable:true})
    gravamenesKey:string | null;

    @Column({name:'gravamenes_emitido', type:'date', nullable:true})
    gravamenesEmitido:string | null;

    @Column({name:'mandato_version', type:'varchar', length:20, nullable:true})
    mandatoVersion:string | null;

    @Column({name:'mandato_aceptado_en', type:'timestamptz', nullable:true})
    mandatoAceptadoEn:Date | null;

    // Quién revisó queda en la auditoría.
    @Column({type:'jsonb', nullable:true})
    revision:{checklist:Record<string, boolean>, externo:{resultado:string, fuente:string} | null, en:string} | null;

    @CreateDateColumn({name:'creado_en'})
    creadoEn:Date;

    @UpdateDateColumn({name:'actualizado_en'})
    actualizadoEn:Date;
}
