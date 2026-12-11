import { Transform } from "class-transformer";
import { Equals, IsEmail, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Validate, ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface } from "class-validator";

// Acepta formatos como "9 1234 5678" o "+56 9 1234-5678" y los deja como +569XXXXXXXX.
export function normalizarCelular(valor: string): string {
    const digitos = valor.replace(/\D/g, '');
    if (/^569\d{8}$/.test(digitos)) return '+' + digitos;
    if (/^9\d{8}$/.test(digitos)) return '+56' + digitos;
    return valor.trim();
}

@ValidatorConstraint({name:'soloConModelo'})
class SoloConModelo implements ValidatorConstraintInterface{
    validate(_valor:unknown, {object}:ValidationArguments){
        return (object as CrearSolicitudDto).id_modelo_casa != null;
    }
    defaultMessage(){
        return 'La casa se indica junto con su modelo';
    }
}

export class CrearSolicitudDto{
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    nombre:string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    apellido:string;

    @IsEmail()
    correo:string;

    @Transform(({value}) => typeof value === 'string' ? normalizarCelular(value) : value)
    @IsString()
    @Matches(/^\+569\d{8}$/, {message:'El celular debe ser un móvil chileno: +56 9 XXXX XXXX'})
    celular:string;

    @IsOptional()
    @IsString()
    // El formulario es público: sin este tope un bot podría guardar textos enormes.
    @MaxLength(2000)
    mensaje?:string;
    
    // Exactamente uno de los dos (lo revisa SolicitudService): un modelo o un local de strip center.
    @IsOptional()
    @IsUUID()
    id_modelo_casa?:string;

    @IsOptional()
    @IsUUID()
    id_local?:string;

    // La casa concreta por la que se consulta el arriendo; solo tiene sentido dentro de su modelo.
    @IsOptional()
    @IsUUID()
    @Validate(SoloConModelo)
    id_unidad?:string;

    @IsOptional()
    @IsISO8601({strict:true})
    visitaPreferida?:string;

    @Equals(true, {message:'Debes aceptar la política de privacidad'})
    aceptaPrivacidad:boolean;

}