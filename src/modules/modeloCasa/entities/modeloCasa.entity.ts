import { Column, CreateDateColumn, Entity, Index, JoinColumn, JoinTable, ManyToMany, ManyToOne, OneToMany, PrimaryGeneratedColumn } from "typeorm";
import { Proyecto } from "../../proyecto/entities/proyecto.entity";
import { Caracteristica } from "../../caracteristicas/entities/caracteristica.entity";
import { GaleriaModeloCasa } from "./galeriaModeloCasa.entity";
import { decimalANumero } from "../../../database/transformadores";
import { EstadoModelo, TipoVivienda } from "../modelo-casa.enum";

// UNIQUE (LOWER(nombre_modelo)), creado en la migración NombresUnicos. TypeORM no maneja índices sobre expresiones.
@Index('UQ_modelo_casa_nombre_lower', {synchronize:false})
@Entity('modelo_casa')
export class ModeloCasa{
    @PrimaryGeneratedColumn('uuid')
    id:string;

    @Column({name:'nombre_modelo', length:150})
    nombreModelo:string;

    @Column({name:'tipo_operacion', type:'varchar', length:20})
    tipoOperacion:string;

    @Column({type:'int'})
    dormitorios:number;

    @Column({type:'int'})
    banos:number;
    
    @Column({type:'int',default:0})
    estacionamientos:number;

    @Column({default:false})
    mascotas: boolean;

    @Column({name:'superficie_construida', type:'decimal', transformer:decimalANumero})
    superficieConstruida:number;

    @Column({name:'tipo_vivienda', type:'varchar', length:20, default:TipoVivienda.CASA})
    tipoVivienda:string;

    @Column({name:'superficie_terreno', type:'decimal', nullable:true, transformer:decimalANumero})
    superficieTerreno:number | null;

    @Column({type:'decimal', precision:12, scale:4, transformer:decimalANumero})
    precio:number;

    @Column({type:'varchar', length:3})
    moneda:string;

    @Column({name:'gastos_comunes', type:'int', nullable:true})
    gastosComunes:number | null;

    @Column({name:'modelo_3d_url', type:'varchar', nullable:true})
    modelo3dUrl:string | null;

    // Vista inicial del visor 3D (camera-orbit y camera-target de model-viewer). NULL = encuadre por defecto.
    @Column({name:'camara_3d', type:'varchar', length:80, nullable:true})
    camara3d:string | null;

    @Column({name:'camara_objetivo', type:'varchar', length:80, nullable:true})
    camaraObjetivo:string | null;

    @Column({name:'plano_url', type:'varchar', nullable:true})
    planoUrl:string | null;

    @Column({type:'text', array:true, default:'{}'})
    subsidios:string[];

    @Column({type:'varchar', length:150, nullable:true})
    bono:string | null;

    // Beneficios de un modelo en venta; null = sin ese beneficio. Siempre null en arriendo.
    @Column({name:'descuento_pct', type:'decimal', precision:4, scale:2, nullable:true, transformer:decimalANumero})
    descuentoPct:number | null;

    @Column({name:'pie_cuotas', type:'smallint', nullable:true})
    pieCuotas:number | null;

    @Column({name:'prestamo_pie_pct', type:'decimal', precision:4, scale:2, nullable:true, transformer:decimalANumero})
    prestamoPiePct:number | null;

    @Column({name:'img_principal', type:'varchar',nullable:false})
    imgPrincipal:string;

    // Lo calcula calcularEstado() desde los contadores, no se edita a mano.
    @Column({type:'varchar', length:20, default:EstadoModelo.DISPONIBLE})
    estado:string;

    @Column({type:'int', default:1})
    unidades:number;

    // Estos contadores solo los modifica ReservaService.
    @Column({name:'unidades_reservadas', type:'int', default:0})
    unidadesReservadas:number;

    @Column({name:'unidades_vendidas', type:'int', default:0})
    unidadesVendidas:number;

    // Unidades del modelo que están en arriendo. Lo mantiene el servicio de arriendo.
    @Column({name:'unidades_arriendo', type:'int', default:0})
    unidadesArriendo:number;

    @Column({default:true})
    activo:boolean;

    @CreateDateColumn()
    creadoEn: Date;

    @ManyToOne(()=>Proyecto,{eager:true, nullable:false})
    @JoinColumn({name:'id_proyecto'})
    proyecto:Proyecto

    @ManyToMany(()=> Caracteristica,{eager:true})
    @JoinTable({
        name:'modelo_caracteristica',
        joinColumn:{name:'id_modelo_casa', referencedColumnName:'id'},
        inverseJoinColumn:{name:'id_caracteristica', referencedColumnName:'id'}
    })
    caracteristicas: Caracteristica[];

    @OneToMany(()=> GaleriaModeloCasa,(foto) => foto.modeloCasa,{eager:true, cascade:['insert']})
    fotos:GaleriaModeloCasa[];
}