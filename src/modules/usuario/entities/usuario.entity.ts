import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Rol } from "../../rol/entities/rol.entity";


// UNIQUE (LOWER(correo)), creado en la migración NombresUnicos. TypeORM no maneja índices sobre expresiones.
@Index('UQ_usuario_correo_lower', {synchronize:false})
// UNIQUE (rut) WHERE rut IS NOT NULL, creado en la migración Arriendo.
@Index('UQ_usuario_rut', {synchronize:false})
@Entity('usuario')
export class Usuario {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ unique: true })
    correo: string;

    @Column()
    contrasena: string;

    @Column()
    nombre: string;

    @ManyToOne(()=> Rol,{eager:true, nullable:false})
    @JoinColumn({name:'id_rol'})
    rol:Rol;

    @CreateDateColumn()
    creadoEn: Date;

    @Column({ default: true })
    activo: boolean;

    // Los tokens emitidos antes de esta fecha dejan de servir (ISO 27001 A.5.17).
    @Column({ name: 'contrasena_cambiada_en', type: 'timestamptz', nullable: true })
    contrasenaCambiadaEn: Date | null;

    @Column({ name: 'foto_url', type: 'varchar', length: 500, nullable: true })
    fotoUrl: string | null;

    // Datos de las cuentas PROPIETARIO; quedan en null para el personal.
    @Column({ type: 'varchar', length: 12, nullable: true })
    rut: string | null;

    @Column({ type: 'varchar', length: 20, nullable: true })
    celular: string | null;

    @Column({ name: 'consentimiento_en', type: 'timestamptz', nullable: true })
    consentimientoEn: Date | null;

    @Column({ name: 'correo_confirmado_en', type: 'timestamptz', nullable: true })
    correoConfirmadoEn: Date | null;

    // SHA-256 del token enviado por correo. select:false para que ninguna respuesta lo incluya.
    @Column({ name: 'token_confirmacion', type: 'varchar', length: 64, nullable: true, select: false })
    tokenConfirmacion: string | null;

    @Column({ name: 'token_confirmacion_vence', type: 'timestamptz', nullable: true, select: false })
    tokenConfirmacionVence: Date | null;

}