import { Transform } from "class-transformer";
import { Equals, IsEmail, IsNotEmpty, IsString, Matches, MaxLength } from "class-validator";
import { ContrasenaSegura } from "../../usuario/dto/crearUsuario.dto";
import { normalizarCelular } from "../../solicitud/dto/crearSolicitud.dto";
import { RutChileno } from "../../reserva/rut";

const recortar = ({value}:{value:unknown}) => typeof value === 'string' ? value.trim() : value;

// Autorregistro de un dueño (formulario público /registro).
export class RegistroDto{
    @Transform(recortar)
    @IsString()
    @IsNotEmpty()
    @MaxLength(100)
    nombre:string;

    // En minúsculas, igual que el índice único UQ_usuario_correo_lower, para que "Ana@x.cl" y "ana@x.cl" sean la misma cuenta.
    @Transform(({value}) => typeof value === 'string' ? value.trim().toLowerCase() : value)
    @IsEmail()
    @MaxLength(254)
    correo:string;

    @IsString()
    @ContrasenaSegura()
    contrasena:string;

    @RutChileno()
    rut:string;

    @Transform(({value}) => typeof value === 'string' ? normalizarCelular(value) : value)
    @IsString()
    @Matches(/^\+569\d{8}$/, {message:'El celular debe ser un móvil chileno: +56 9 XXXX XXXX'})
    celular:string;

    @Equals(true, {message:'Debes aceptar la política de privacidad'})
    aceptaPrivacidad:boolean;
}

// La contraseña se pide al confirmar para que solo active la cuenta quien la creó (ver AuthService.confirmarCorreo).
export class ConfirmarCorreoDto{
    @Matches(/^[0-9a-f]{64}$/, {message:'El enlace no es válido'})
    token:string;

    @IsString()
    @IsNotEmpty()
    contrasena:string;
}
