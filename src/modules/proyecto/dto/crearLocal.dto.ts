import { Transform } from "class-transformer";
import { IsEnum, IsNotEmpty, IsNumber, IsPositive, IsString, Max, MaxLength } from "class-validator";
import { Moneda } from "../../modeloCasa/modelo-casa.enum";

export class CrearLocalDto{
    @Transform(({value}) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @IsNotEmpty()
    @MaxLength(10)
    numero:string;

    // Los máximos son los de numeric(8,2) y numeric(12,4).
    @IsNumber({maxDecimalPlaces:2})
    @IsPositive()
    @Max(999999)
    superficie:number;

    @IsNumber({maxDecimalPlaces:4})
    @IsPositive()
    @Max(99999999)
    renta:number;

    @IsEnum(Moneda)
    moneda:Moneda;
}
