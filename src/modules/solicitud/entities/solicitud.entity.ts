import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn } from "typeorm";
import { ModeloCasa } from "../../modeloCasa/entities/modeloCasa.entity";
import { Local } from "../../proyecto/entities/local.entity";
import { Reserva } from "../../reserva/entities/reserva.entity";
import { Unidad } from "../../unidad/entities/unidad.entity";
import { EstadoVisita, MotivoDescarte, OrigenSolicitud } from "../solicitud.enum";

// Los mismos CHECK que crean las migraciones SeguimientoEjecutivo1794800000000, StripCenters1794900000000 y ArriendoUnidades1795100000000.
@Check('CK_solicitud_destino', `num_nonnulls("id_modelo_casa", "id_local") = 1`)
@Check('CK_solicitud_motivo_descarte', `"motivo_descarte" IS NULL OR "motivo_descarte" IN ('PRECIO','CREDITO','UBICACION','OTRA_OPCION','NO_RESPONDE','OTRO','DEVUELTA')`)
@Check('CK_solicitud_descarte', `("descartado_en" IS NULL) = ("motivo_descarte" IS NULL)`)
@Check('CK_solicitud_motivo_detalle', `COALESCE("motivo_descarte" = 'OTRO', false) = ("motivo_descarte_detalle" IS NOT NULL)`)
@Entity('solicitud')
export class Solicitud{
    @PrimaryGeneratedColumn('uuid')
    id:string;

    @Column({length:200})
    nombre:string;

    @Column({length:200})
    apellido:string;

    @Column()
    correo:string;

    @Column({length:20})
    celular:string;

    @Column({type:'text', nullable:true})
    mensaje:string | null;

    @Column({default:false})
    contactado:boolean;

    @Column({name:'consentimiento_en', type:'timestamp', nullable:true})
    consentimientoEn: Date | null;

    @Column({name:'visita_preferida', type:'timestamptz', nullable:true})
    visitaPreferida: Date | null;

    // null si no hay visita. Al reagendar queda una nota con la fecha anterior.
    @Column({name:'visita_estado', type:'varchar', length:20, nullable:true})
    visitaEstado: EstadoVisita | null;

    @Column({type:'varchar', length:20, default:OrigenSolicitud.WEB})
    origen: OrigenSolicitud;

    // Día acordado para volver a llamar, "AAAA-MM-DD" (Postgres entrega las columnas date como texto).
    @Column({name:'proximo_contacto', type:'date', nullable:true})
    proximoContacto: string | null;

    // Si tiene valor, la solicitud está descartada; va siempre junto con el motivo.
    @Column({name:'descartado_en', type:'timestamptz', nullable:true})
    descartadoEn: Date | null;

    @Column({name:'motivo_descarte', type:'varchar', length:20, nullable:true})
    motivoDescarte: MotivoDescarte | null;

    // Solo con el motivo OTRO.
    @Column({name:'motivo_descarte_detalle', type:'varchar', length:200, nullable:true})
    motivoDescarteDetalle: string | null;

    @CreateDateColumn({name:'creado_en'})
    creadoEn: Date;

    // Una solicitud es por un modelo o por un local de strip center, nunca ambos (CK_solicitud_destino).
    @ManyToOne(()=> ModeloCasa,{nullable:true})
    @JoinColumn({name:'id_modelo_casa'})
    modeloCasa: ModeloCasa | null;

    @Index('IDX_solicitud_local')
    @ManyToOne(()=> Local,{nullable:true})
    @JoinColumn({name:'id_local', foreignKeyConstraintName:'FK_solicitud_local'})
    local: Local | null;

    // La casa concreta por la que pregunta (arriendo). Si la unidad se borra, la solicitud queda sin ella.
    @Index('IDX_solicitud_unidad')
    @ManyToOne(()=> Unidad,{nullable:true, onDelete:'SET NULL'})
    @JoinColumn({name:'id_unidad', foreignKeyConstraintName:'FK_solicitud_unidad'})
    unidad: Unidad | null;

    @OneToMany(()=> Reserva, (reserva) => reserva.solicitud)
    reservas: Reserva[];


}