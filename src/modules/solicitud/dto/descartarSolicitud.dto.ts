import { Transform } from "class-transformer";
import { IsIn, IsNotEmpty, IsString, MaxLength, ValidateIf } from "class-validator";
import { MotivoDescarte } from "../solicitud.enum";

// DEVUELTA solo la pone la devolución por no pago, no el ejecutivo.
const MOTIVOS_DESCARTABLES = Object.values(MotivoDescarte).filter((motivo) => motivo !== MotivoDescarte.DEVUELTA);

export class DescartarSolicitudDto{
    @IsIn(MOTIVOS_DESCARTABLES)
    motivo: MotivoDescarte;

    // Obligatorio con OTRO; con los demás motivos el servicio lo ignora.
    @ValidateIf((dto:DescartarSolicitudDto) => dto.motivo === MotivoDescarte.OTRO)
    @Transform(({value}) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @IsNotEmpty({message:'Escribe el motivo del descarte'})
    @MaxLength(200)
    detalle?: string;
}
