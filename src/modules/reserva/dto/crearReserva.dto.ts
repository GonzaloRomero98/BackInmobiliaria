import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { RutChileno } from "../rut";

export class CrearReservaDto{
    @IsUUID()
    id_solicitud:string;

    @RutChileno()
    rut:string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    lote?:string;
}
