import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Proyecto } from "./entities/proyecto.entity";
import { NormativaProyecto } from "./entities/normativaProyecto.entity";
import { PoryectoController } from "./proyecto.controller";
import { ProyectoService } from "./proyecto.service";
import { EntornoService } from "./entorno.service";
import { Ciudad } from "../ubicacion/entities/ciudad.entity";
import { AuthModule } from "../auth/auth.module";
import { S3Module } from "../s3/s3.module";
import { Local } from "./entities/local.entity";
import { LocalController } from "./local.controller";
import { LocalService } from "./local.service";

@Module({
    imports:[TypeOrmModule.forFeature([Proyecto, Ciudad, NormativaProyecto, Local]), AuthModule, S3Module],
    controllers:[PoryectoController, LocalController],
    providers:[ProyectoService, EntornoService, LocalService],
})
export class ProyectoModule{}
