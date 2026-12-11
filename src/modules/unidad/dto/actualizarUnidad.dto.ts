import { Transform } from "class-transformer";
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from "class-validator";

export class ActualizarUnidadDto{
    // Solo se omite si no viene: null no vale, porque la columna es NOT NULL.
    @ValidateIf((dto) => dto.numero !== undefined)
    @Transform(({value}) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @IsNotEmpty()
    @MaxLength(20)
    numero?:string;

    // null deja la unidad sin piso.
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(200)
    piso?:number | null;
}
