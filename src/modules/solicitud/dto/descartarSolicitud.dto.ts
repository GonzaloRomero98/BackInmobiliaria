import { Transform } from "class-transformer";
import { IsEnum, IsNotEmpty, IsString, MaxLength, ValidateIf } from "class-validator";
import { MotivoDescarte } from "../solicitud.enum";

export class DescartarSolicitudDto{
    @IsEnum(MotivoDescarte)
    motivo: MotivoDescarte;

    // Obligatorio con OTRO; con los demás motivos el servicio lo ignora.
    @ValidateIf((dto:DescartarSolicitudDto) => dto.motivo === MotivoDescarte.OTRO)
    @Transform(({value}) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @IsNotEmpty({message:'Escribe el motivo del descarte'})
    @MaxLength(200)
    detalle?: string;
}
