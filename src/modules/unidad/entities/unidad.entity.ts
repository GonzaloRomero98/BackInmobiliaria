import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { ModeloCasa } from "../../modeloCasa/entities/modeloCasa.entity";
import { Proyecto } from "../../proyecto/entities/proyecto.entity";

export type EstadoArriendo = 'DISPONIBLE' | 'ARRENDADA';

// Una unidad física del loteo (un lote o un departamento). Su estado no se guarda: sale de las reservas activas.
// UNIQUE (id_proyecto, LOWER(numero)) está en la migración UnidadesIndividuales: TypeORM no maneja índices sobre expresiones.
@Index('UQ_unidad_proyecto_numero', {synchronize:false})
@Entity('unidad')
export class Unidad{
    @PrimaryGeneratedColumn('uuid', {primaryKeyConstraintName:'PK_unidad'})
    id:string;

    @Index('IDX_unidad_modelo')
    @ManyToOne(()=> ModeloCasa, {nullable:false, onDelete:'CASCADE'})
    @JoinColumn({name:'id_modelo_casa', foreignKeyConstraintName:'FK_unidad_modelo'})
    modeloCasa:ModeloCasa;

    // Copia del proyecto del modelo, para que el número sea único en todo el loteo.
    @ManyToOne(()=> Proyecto, {nullable:false, onDelete:'CASCADE'})
    @JoinColumn({name:'id_proyecto', foreignKeyConstraintName:'FK_unidad_proyecto'})
    proyecto:Proyecto;

    // "7", "1004", "A-12": texto para poder renumerar como el loteo real.
    @Column({type:'varchar', length:20})
    numero:string;

    // Solo departamentos.
    @Column({type:'int', nullable:true})
    piso:number | null;

    // null = la unidad no está en arriendo. Los CHECK están en la migración ArriendoUnidades.
    @Column({type:'varchar', length:12, nullable:true})
    arriendo:EstadoArriendo | null;

    // Pesos al mes. Va siempre junto con arriendo (CK_unidad_arriendo).
    @Column({type:'int', nullable:true})
    renta:number | null;

    @CreateDateColumn({name:'creado_en'})
    creadoEn:Date;
}
