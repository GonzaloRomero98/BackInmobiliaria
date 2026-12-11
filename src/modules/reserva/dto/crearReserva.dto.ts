import { IsBoolean, IsOptional, IsUUID } from "class-validator";
import { RutChileno } from "../rut";

export class CrearReservaDto{
    @IsUUID()
    id_solicitud:string;

    @RutChileno()
    rut:string;

    @IsUUID()
    id_unidad:string;

    @IsOptional()
    @IsBoolean()
    otroModelo?:boolean;
}
