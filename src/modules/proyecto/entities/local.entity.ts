import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Proyecto } from "./proyecto.entity";
import { decimalANumero } from "../../../database/transformadores";
import { Moneda } from "../../modeloCasa/modelo-casa.enum";
import { EstadoLocal } from "../proyecto.enum";

// Local de un strip center, se arrienda por separado. Los CHECK repiten los de la migración StripCenters.
// UNIQUE (id_proyecto, LOWER(numero)) también está en la migración: TypeORM no maneja índices sobre expresiones.
@Index('UQ_local_proyecto_numero', {synchronize:false})
@Check('CK_local_superficie', `"superficie" > 0`)
@Check('CK_local_renta', `"renta" > 0`)
@Check('CK_local_moneda', `"moneda" IN ('UF','CLP')`)
@Check('CK_local_estado', `"estado" IN ('DISPONIBLE','ARRENDADO')`)
@Entity('local')
export class Local{
    @PrimaryGeneratedColumn('uuid', {primaryKeyConstraintName:'PK_local'})
    id:string;

    @Index('IDX_local_proyecto')
    @ManyToOne(()=> Proyecto, {nullable:false, onDelete:'CASCADE'})
    @JoinColumn({name:'id_proyecto', foreignKeyConstraintName:'FK_local_proyecto'})
    proyecto:Proyecto;

    // El que aparece en el plano ("1", "2A").
    @Column({length:10})
    numero:string;

    @Column({type:'decimal', precision:8, scale:2, transformer:decimalANumero})
    superficie:number;

    // Renta mensual.
    @Column({type:'decimal', precision:12, scale:4, transformer:decimalANumero})
    renta:number;

    @Column({type:'varchar', length:3})
    moneda:Moneda;

    @Column({type:'varchar', length:20, default:EstadoLocal.DISPONIBLE})
    estado:EstadoLocal;

    @CreateDateColumn({name:'creado_en'})
    creadoEn:Date;
}
