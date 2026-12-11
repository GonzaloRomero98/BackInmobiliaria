import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Reserva } from "./entities/reserva.entity";
import { Solicitud } from "../solicitud/entities/solicitud.entity";
import { ModeloCasa } from "../modeloCasa/entities/modeloCasa.entity";
import { Unidad } from "../unidad/entities/unidad.entity";
import { NotaSolicitud } from "../solicitud/entities/notaSolicitud.entity";
import { AuthModule } from "../auth/auth.module";
import { UnidadModule } from "../unidad/unidad.module";
import { ReservaController } from "./reserva.controller";
import { ReservaService } from "./reserva.service";

@Module({
    imports:[TypeOrmModule.forFeature([Reserva, Solicitud, ModeloCasa, Unidad, NotaSolicitud]), AuthModule, UnidadModule],
    controllers:[ReservaController],
    providers:[ReservaService],
})
export class ReservaModule{}
