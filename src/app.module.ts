import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { ScheduleModule } from "@nestjs/schedule";
import { S3Module } from "./modules/s3/s3.module";
import { AuthModule } from "./modules/auth/auth.module";
import { UsuarioModule } from "./modules/usuario/usuario.module";
import { UbicacionModule } from "./modules/ubicacion/ubicacion.module";
import { RolModule } from "./modules/rol/rol.module";
import { ProyectoModule } from "./modules/proyecto/proyecto.module";
import { ModeloCasaModule } from "./modules/modeloCasa/modelo-casa.module";
import { CaracteristicaModule } from "./modules/caracteristicas/caracteristica.module";
import { SolicitudModule } from "./modules/solicitud/solicitud.module";
import { ReservaModule } from "./modules/reserva/reserva.module";
import { UnidadModule } from "./modules/unidad/unidad.module";
import { AuditoriaModule } from "./modules/auditoria/auditoria.module";
import { AuditoriaMiddleware } from "./modules/auditoria/auditoria.middleware";
import { EstadoBaseDatosModule } from "./modules/estadoBaseDatos/estado-base-datos.module";
import { MetricasModule } from "./modules/metricas/metricas.module";
import { opcionesBaseDatos } from "./database/opciones-bd";
import { esLecturaSsr } from "./limite-ssr";
import { DuplicadoFilter } from "./database/duplicado.filter";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        opcionesBaseDatos((clave) => config.get<string>(clave)),
    }),
    // Límite general por IP. El login y el formulario público tienen límites más estrictos,
    // y las lecturas del SSR de Next quedan fuera (limite-ssr.ts).
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 100 }],
      skipIf: (contexto) => esLecturaSsr(contexto.switchToHttp().getRequest()),
    }),
    ScheduleModule.forRoot(),
    AuditoriaModule,
    EstadoBaseDatosModule,
    S3Module,
    AuthModule,
    UsuarioModule,
    UbicacionModule,
    RolModule,
    ProyectoModule,
    ModeloCasaModule,
    CaracteristicaModule,
    SolicitudModule,
    ReservaModule,
    UnidadModule,
    MetricasModule
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: DuplicadoFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuditoriaMiddleware).forRoutes("*");
  }
}
