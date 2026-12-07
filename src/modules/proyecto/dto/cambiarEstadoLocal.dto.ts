import { IsEnum } from "class-validator";
import { EstadoLocal } from "../proyecto.enum";

export class CambiarEstadoLocalDto{
    @IsEnum(EstadoLocal, {message:'El estado debe ser DISPONIBLE o ARRENDADO'})
    estado:EstadoLocal;
}
