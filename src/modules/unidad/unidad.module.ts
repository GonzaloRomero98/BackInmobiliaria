import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Unidad } from "./entities/unidad.entity";
import { AuthModule } from "../auth/auth.module";
import { UnidadController } from "./unidad.controller";
import { UnidadService } from "./unidad.service";

@Module({
    imports:[TypeOrmModule.forFeature([Unidad]), AuthModule],
    controllers:[UnidadController],
    providers:[UnidadService],
    exports:[UnidadService],
})
export class UnidadModule{}
