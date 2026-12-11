import { IsIn } from "class-validator";
import type { EstadoArriendo } from "../entities/unidad.entity";

export class CambiarEstadoArriendoDto{
    @IsIn(['DISPONIBLE', 'ARRENDADA'], {message:'El estado debe ser DISPONIBLE o ARRENDADA'})
    estado:EstadoArriendo;
}
