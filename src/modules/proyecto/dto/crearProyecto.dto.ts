import { IsBoolean, IsDateString, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Matches, Max, MaxLength, Min, ValidateBy } from "class-validator";
import { EtapaProyecto } from "../proyecto.enum";
import { HorariosSala, horariosValidos } from "../horarioSala";
import { UrlHttps } from "../../s3/s3.archivos";

export class CrearProyectoDto{
    @IsString()
    @IsNotEmpty()
    @MaxLength(150)
    nombre:string;

    @IsInt()
    @IsPositive()
    id_ciudad:number;

    @IsOptional()
    @IsString()
    descripcion?:string;

    @IsString()
    @UrlHttps()
    imagenPortada:string;

    @IsOptional()
    @IsString()
    @MaxLength(200)
    direccion?:string;

    @IsOptional()
    @IsNumber({maxDecimalPlaces:6})
    @Min(-90)
    @Max(90)
    latitud?:number;

    @IsOptional()
    @IsNumber({maxDecimalPlaces:6})
    @Min(-180)
    @Max(180)
    longitud?:number;

    @IsOptional()
    @IsEnum(EtapaProyecto)
    etapa?:EtapaProyecto | null;

    @IsOptional()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, {message:'La fecha de entrega debe tener el formato AAAA-MM-DD.'})
    @IsDateString({strict:true})
    fechaEntrega?:string | null;

    @IsOptional()
    @IsString()
    @MaxLength(200)
    salaDireccion?:string | null;

    @IsOptional()
    @IsString()
    @MaxLength(150)
    salaHorario?:string | null;

    @IsOptional()
    @ValidateBy({name:'horariosSala', validator:{
        validate:horariosValidos,
        defaultMessage:() => 'salaHorarios debe tener días lun a dom con tramos ["HH:MM","HH:MM"] donde la apertura es antes del cierre',
    }})
    salaHorarios?:HorariosSala | null;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    salaTelefono?:string | null;

    @IsOptional()
    @IsNumber({maxDecimalPlaces:6})
    @Min(-90)
    @Max(90)
    salaLatitud?:number | null;

    @IsOptional()
    @IsNumber({maxDecimalPlaces:6})
    @Min(-180)
    @Max(180)
    salaLongitud?:number | null;

    @IsOptional()
    @IsBoolean()
    confirmarCercania?:boolean;

    @IsOptional()
    @IsBoolean()
    esStripCenter?:boolean;

    // Plano del proyecto: de locales en un strip center o del loteo en uno de viviendas.
    @IsOptional()
    @IsString()
    @UrlHttps()
    planoUrl?:string | null;
}
