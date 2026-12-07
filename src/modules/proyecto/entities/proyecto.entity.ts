import { Check, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Ciudad } from "../../ubicacion/entities/ciudad.entity";
import { decimalANumero } from "../../../database/transformadores";
import type { Entorno } from "../entorno.service";
import type { HorariosSala } from "../horarioSala";

// El mismo CHECK que crea la migración StripCenters1794900000000.
@Check('CK_proyecto_tipo', `NOT ("de_particular" AND "es_strip_center")`)
@Entity('proyecto')
export class Proyecto{
    @PrimaryGeneratedColumn('uuid')
    id:string;

    @Column({length:150})
    nombre:string;

    @Column({type:'text', nullable:false})
    descripcion:string;

    @Column({name:'imagen_portada', type:'varchar', nullable:true})
    imagenPortada: string;

    @Column({type:'varchar', length:200, nullable:true})
    direccion: string | null;

    @Column({type:'decimal', precision:9, scale:6, nullable:true, transformer:decimalANumero})
    latitud: number | null;

    @Column({type:'decimal', precision:9, scale:6, nullable:true, transformer:decimalANumero})
    longitud: number | null;

    // Servicios cercanos calculados con OpenStreetMap al guardar la ubicación. Se piden aparte en /entorno.
    @Column({type:'jsonb', nullable:true, select:false})
    entorno: Entorno | null;

    @Column({name:'entorno_actualizado_en', type:'timestamp', nullable:true, select:false})
    entornoActualizadoEn: Date | null;

    @Column({type:'varchar', length:20, nullable:true})
    etapa: string | null;

    // pg entrega las columnas date como texto 'YYYY-MM-DD'.
    @Column({name:'fecha_entrega', type:'date', nullable:true})
    fechaEntrega: string | null;

    @Column({name:'sala_direccion', type:'varchar', length:200, nullable:true})
    salaDireccion: string | null;

    @Column({name:'sala_horario', type:'varchar', length:150, nullable:true})
    salaHorario: string | null;

    // salaHorario es el texto que se muestra; este es el horario que se usa para agendar visitas.
    @Column({name:'sala_horarios', type:'jsonb', nullable:true})
    salaHorarios: HorariosSala | null;

    @Column({name:'sala_telefono', type:'varchar', length:20, nullable:true})
    salaTelefono: string | null;

    @Column({name:'sala_latitud', type:'decimal', precision:9, scale:6, nullable:true, transformer:decimalANumero})
    salaLatitud: number | null;

    @Column({name:'sala_longitud', type:'decimal', precision:9, scale:6, nullable:true, transformer:decimalANumero})
    salaLongitud: number | null;

    @Column({default:true})
    activo:boolean;

    // Casa en arriendo de un propietario: no se lista como proyecto de la inmobiliaria (se administra en Arriendos).
    @Column({name:'de_particular', default:false})
    deParticular:boolean;

    // Fila de locales comerciales que se arriendan por separado (entidad Local). Se fija al crear y no se edita.
    @Column({name:'es_strip_center', default:false})
    esStripCenter:boolean;

    // Imagen del plano con los locales numerados; solo en strip centers.
    @Column({name:'plano_url', type:'varchar', nullable:true})
    planoUrl:string | null;

    @CreateDateColumn({name:'creado_en'})
    creadoEn:Date;

    @ManyToOne(()=> Ciudad,{eager:true, nullable:false})
    @JoinColumn({name:'id_ciudad'})
    ciudad:Ciudad;
}