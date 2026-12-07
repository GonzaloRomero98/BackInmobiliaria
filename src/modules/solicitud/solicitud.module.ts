import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Solicitud } from "./entities/solicitud.entity";
import { ModeloCasa } from "../modeloCasa/entities/modeloCasa.entity";
import { Reserva } from "../reserva/entities/reserva.entity";
import { AuthModule } from "../auth/auth.module";
import { SolicitudController } from "./solicitud.controller";
import { SolicitudService } from "./solicitud.service";
import { NotaSolicitud } from "./entities/notaSolicitud.entity";
import { Cotizacion } from "./entities/cotizacion.entity";
import { Local } from "../proyecto/entities/local.entity";

@Module({
    // CorreoService viene de AuthModule (una sola instancia, un solo tope diario).
    imports:[TypeOrmModule.forFeature([Solicitud, ModeloCasa, Reserva, NotaSolicitud, Cotizacion, Local]), AuthModule],
    controllers:[SolicitudController],
    providers:[SolicitudService],
})
export class SolicitudModule{}