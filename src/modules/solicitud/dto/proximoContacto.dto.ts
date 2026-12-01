import { IsISO8601, Matches, ValidateIf } from "class-validator";

export class ProximoContactoDto{
    // Solo el día (AAAA-MM-DD). null la quita; si falta, es un error para no borrarla por accidente.
    @ValidateIf((dto:ProximoContactoDto) => dto.fecha !== null)
    @Matches(/^\d{4}-\d{2}-\d{2}$/, {message:'La fecha debe tener el formato AAAA-MM-DD'})
    @IsISO8601({strict:true})
    fecha: string | null;
}
