import { AfterLoad, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { Solicitud } from "../../solicitud/entities/solicitud.entity";
import { Unidad } from "../../unidad/entities/unidad.entity";
import { EstadoReserva } from "../reserva.enum";

// El índice parcial (id_unidad) WHERE estado IN ('RESERVADA','VENDIDA') está en la migración UnidadesIndividuales:
// TypeORM no lo maneja y así la BD impide dos reservas activas sobre la misma unidad.
@Index('UQ_reserva_unidad_activa', {synchronize:false})
@Entity('reserva')
export class Reserva{
    @PrimaryGeneratedColumn('uuid')
    id:string;

    // Sin cascada: la BD no deja borrar una solicitud que tenga reservas. SolicitudService borra antes las anuladas,
    // así que si el borrado falla es porque hay una reserva activa o una venta (ver borrarSolicitudes).
    @ManyToOne(()=> Solicitud, (solicitud) => solicitud.reservas, {nullable:false, onDelete:'NO ACTION'})
    @JoinColumn({name:'id_solicitud'})
    solicitud:Solicitud;

    // Las reservas anuladas viejas pueden quedar sin unidad.
    @ManyToOne(()=> Unidad, {nullable:true, onDelete:'SET NULL'})
    @JoinColumn({name:'id_unidad', foreignKeyConstraintName:'FK_reserva_unidad'})
    unidad:Unidad | null;

    // No se guarda: es el número de la unidad, para que el resto del código siga leyendo reserva.lote.
    lote:string | null;

    @AfterLoad()
    calcularLote(){
        this.lote = this.unidad?.numero ?? null;
    }

    @Column({type:'varchar', length:12})
    rut:string;

    @Column({type:'varchar', length:20, default:EstadoReserva.RESERVADA})
    estado:string;

    @CreateDateColumn({name:'creado_en'})
    creadoEn:Date;

    @UpdateDateColumn({name:'actualizado_en'})
    actualizadoEn:Date;
}
