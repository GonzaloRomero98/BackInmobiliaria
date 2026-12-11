import { ArrayUnique, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, MaxLength, Min } from "class-validator";
import { Moneda, SUBSIDIOS, TipoOperacion, TipoVivienda } from "../modelo-casa.enum";
import { UrlHttps } from "../../s3/s3.archivos";

export class CrearModeloCasaDto{
    @IsUUID()
    id_proyecto:string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(150)
    nombreModelo:string;

    @IsEnum(TipoOperacion)
    tipoOperacion:TipoOperacion;

    @IsInt()
    @Min(0)
    dormitorios:number;

    @IsInt()
    @Min(1)
    banos:number;

    @IsInt()
    @Min(0)
    estacionamiento:number;

    @IsBoolean()
    @IsNotEmpty()
    mascotas:boolean;

    @IsNumber({maxDecimalPlaces:2})
    @IsPositive()
    superficieConstruida:number;

    @IsOptional()
    @IsEnum(TipoVivienda)
    tipoVivienda?:TipoVivienda;

    @IsOptional()
    @IsNumber({maxDecimalPlaces:2})
    @IsPositive()
    superficieTerreno?:number | null;

    @IsNumber({maxDecimalPlaces:4})
    @IsPositive()
    precio:number;

    @IsEnum(Moneda)
    moneda:Moneda;

    @IsOptional()
    @IsInt()
    @Min(0)
    gastosComunes?:number | null;

    @IsOptional()
    @IsString()
    @UrlHttps()
    modelo3dUrl?:string | null;

    @IsOptional()
    @IsString()
    @UrlHttps()
    planoUrl?:string | null;

    @IsOptional()
    @IsArray()
    @ArrayUnique()
    @IsIn(SUBSIDIOS, {each:true})
    subsidios?:string[];

    @IsOptional()
    @IsString()
    @MaxLength(150)
    bono?:string | null;

    @IsString()
    @UrlHttps()
    imgPrincipal:string;

    @IsArray()
    @IsInt({each:true})
    caracteristicasID:number[];

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(9999)
    unidades?:number;

    // Solo departamentos: los números salen de los pisos y la terminación (ej. 1 a 10 con "01" da 101, 201... 1001).
    // Mismas reglas que AgregarUnidadesDto; el cruce con tipoVivienda se revisa en el servicio.
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(200)
    pisoDesde?:number;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(200)
    pisoHasta?:number;

    @IsOptional()
    @IsString()
    @Matches(/^[0-9A-Za-z]{1,3}$/, {message:'La terminación debe tener de 1 a 3 letras o dígitos'})
    terminacion?:string;

    @IsOptional()
    @IsBoolean()
    activo?:boolean;

    // El admin confirma guardar aunque la casa exceda el máximo construido de la normativa.
    @IsOptional()
    @IsBoolean()
    confirmarExceso?:boolean;
}