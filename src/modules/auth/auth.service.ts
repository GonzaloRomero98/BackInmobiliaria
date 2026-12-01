import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { ConfigService } from "@nestjs/config";
import { Cron, CronExpression } from "@nestjs/schedule";
import { IsNull, LessThan, QueryFailedError, Repository } from "typeorm";
import { createHash, randomBytes, randomUUID } from "crypto";
import { UsuarioService } from "../usuario/usuario.service";
import { JwtService } from '@nestjs/jwt';
import { LoginDto } from "./dto/login.dto";
import { ConfirmarCorreoDto, RegistroDto } from "./dto/registro.dto";
import { SesionCerrada } from "./entities/sesionCerrada.entity";
import { Usuario } from "../usuario/entities/usuario.entity";
import { RolService } from "../rol/rol.service";
import { RolUsuario } from "../rol/rol.enum";
import { CorreoService, nombreParaSaludo } from "../correo/correo.service";
import * as bcrypt from 'bcrypt'

// Bloqueo por correo e IP además del límite por IP: tras 5 fallos ese correo queda bloqueado 15 minutos desde esa IP.
// Es por correo e IP, y no solo por correo, para que nadie pueda dejar fuera al admin fallando a propósito desde otra IP.
export const MAX_INTENTOS_FALLIDOS = 5;
export const BLOQUEO_MS = 15 * 60_000;

// Mismo costo que las contraseñas reales, para que la comparación tarde lo mismo.
const HASH_RELLENO = bcrypt.hashSync('relleno-sin-uso', 10);

export const MENSAJE_REGISTRO = 'Si los datos son válidos, te enviamos un correo para confirmar tu cuenta.';
const TOKEN_CONFIRMACION_MS = 24 * 3600_000;
export const DIAS_SIN_CONFIRMAR = 7;
const sha256 = (texto:string) => createHash('sha256').update(texto).digest('hex');
const esDuplicado = (error:unknown) => error instanceof QueryFailedError && (error as {code?:string}).code === '23505';

@Injectable()
export class AuthService{
    // Mejora pendiente: el contador está en memoria, se pierde al reiniciar y no se comparte entre instancias.
    // Con más de una instancia habría que moverlo a la BD o a Redis.
    private readonly fallidos = new Map<string, {intentos:number, ultimo:number}>();
    private readonly logger = new Logger('Auth');
    private readonly urlSitio: string;

    constructor(private readonly usuarioService:UsuarioService,
        private readonly jwtService: JwtService,
        @InjectRepository(SesionCerrada)
        private readonly sesionesCerradas: Repository<SesionCerrada>,
        @InjectRepository(Usuario)
        private readonly usuarios: Repository<Usuario>,
        private readonly rolService: RolService,
        private readonly correoService: CorreoService,
        config: ConfigService,
    ){
        // Sin URL_SITIO se usa el primer origen permitido por CORS, que es el del frontend.
        const url = config.get<string>('URL_SITIO') || (config.get<string>('CORS_ORIGINS') ?? 'http://localhost:3000').split(',')[0].trim();
        this.urlSitio = url.replace(/\/+$/, '');
    }

    async loginUsuario(loginDto:LoginDto, ip = ''){
        // También cuenta para correos que no existen, así el bloqueo no revela qué cuentas hay.
        const clave = `${loginDto.correo.toLowerCase()}|${ip}`;
        const ahora = Date.now();
        const registro = this.fallidos.get(clave);
        if(registro && ahora - registro.ultimo >= BLOQUEO_MS){
            this.fallidos.delete(clave);
        }else if(registro && registro.intentos >= MAX_INTENTOS_FALLIDOS){
            throw new HttpException('Demasiados intentos fallidos. Intenta de nuevo en 15 minutos.', HttpStatus.TOO_MANY_REQUESTS);
        }

        const usuario  = await this.usuarioService.usuarioPorCorreo(loginDto.correo);
        // bcrypt corre siempre, aunque el correo no exista, para que el tiempo de respuesta no revele qué cuentas hay (ISO 27001 A.8.5).
        const contrasenaValida = await bcrypt.compare(loginDto.contrasena, usuario?.contrasena ?? HASH_RELLENO);
        if(!usuario || !usuario.activo || !contrasenaValida){
            this.registrarFallo(clave, ahora);
            throw new UnauthorizedException('Credenciales incorrectas')
        }

        this.fallidos.delete(clave);
        // Solo se dice con la contraseña correcta, así no revela a terceros qué correos tienen cuenta.
        if(!usuario.correoConfirmadoEn){
            throw new ForbiddenException('Confirma tu correo antes de entrar');
        }
        return this.generarToken(usuario.id, usuario.correo, usuario.rol.nombre);
    }

    // Registro público de dueños. Nunca lanza por lo que hay en la BD: el controlador responde lo mismo en todos los
    // casos, para no revelar qué correos o RUT tienen cuenta. Los correos no se esperan y bcrypt corre siempre,
    // así el tiempo de respuesta tampoco lo revela.
    async registrarPropietario(dto:RegistroDto):Promise<void>{
        const contrasena = await bcrypt.hash(dto.contrasena, 10);
        const [existente, duenoRut] = await Promise.all([
            this.usuarioService.usuarioPorCorreo(dto.correo),
            this.usuarios.findOne({where:{rut:dto.rut}}),
        ]);
        const pendiente = existente?.rol.nombre === RolUsuario.PROPIETARIO && existente.activo && !existente.correoConfirmadoEn;

        // Personal, cuentas confirmadas o desactivadas: no se tocan.
        if(existente && !pendiente){
            this.enviar(existente.correo, 'Ya tienes una cuenta en Inmocap', existente.nombre, [
                'Alguien, quizá tú, intentó crear una cuenta de Inmocap con este correo, pero ya tienes una.',
                `Puedes iniciar sesión en ${this.urlSitio}/login. Si no fuiste tú, ignora este mensaje: tu cuenta no cambió.`,
            ]);
            return;
        }
        if(duenoRut && duenoRut.id !== existente?.id){
            this.enviar(duenoRut.correo, 'Intento de registro con tu RUT en Inmocap', duenoRut.nombre, [
                'Alguien intentó crear una cuenta de Inmocap con el RUT de tu cuenta. No se creó ninguna cuenta nueva.',
                `Si fuiste tú, ya puedes iniciar sesión con este correo en ${this.urlSitio}/login.`,
            ]);
            return;
        }

        const token = randomBytes(32).toString('hex');
        const datos = {
            nombre:dto.nombre, rut:dto.rut, celular:dto.celular, contrasena,
            consentimientoEn:new Date(),
            tokenConfirmacion:sha256(token),
            tokenConfirmacionVence:new Date(Date.now() + TOKEN_CONFIRMACION_MS),
        };
        try{
            if(existente){
                // Se reemplazan los datos con los del último registro. La condición evita escribir sobre una cuenta que
                // se confirmó entre la lectura y esta escritura. Quien no controla el correo no puede confirmar
                // (el enlace llega al correo), y quien lo controla debe dar esta contraseña al confirmar.
                const {affected} = await this.usuarios.update({id:existente.id, correoConfirmadoEn:IsNull()}, datos);
                if(!affected) return;
            }else{
                const rol = await this.rolService.ObtenerRolByNombre(RolUsuario.PROPIETARIO);
                if(!rol) throw new Error('Falta el rol PROPIETARIO (migración Arriendo)');
                await this.usuarios.save(this.usuarios.create({...datos, correo:dto.correo, rol, correoConfirmadoEn:null}));
            }
        }catch(error){
            // Dos registros simultáneos con el mismo correo o RUT: el índice único rechaza el segundo.
            if(esDuplicado(error)) return;
            throw error;
        }
        this.enviar(dto.correo, 'Confirma tu cuenta de Inmocap', dto.nombre, [
            'Para activar tu cuenta de propietario abre este enlace dentro de las próximas 24 horas e ingresa la contraseña que elegiste:',
            `${this.urlSitio}/confirmar?token=${token}`,
            `Si no fuiste tú, ignora este mensaje: la cuenta se borra sola en ${DIAS_SIN_CONFIRMAR} días.`,
        ]);
    }

    // Pide la contraseña además del token: así quien escribió el correo de otra persona en /registro no puede quedarse
    // con la cuenta cuando esa persona abre el enlace. Un solo mensaje para todos los fallos.
    async confirmarCorreo({token, contrasena}:ConfirmarCorreoDto):Promise<void>{
        const tokenConfirmacion = sha256(token);
        const usuario = await this.usuarios.findOne({
            where:{tokenConfirmacion},
            select:{id:true, contrasena:true, tokenConfirmacionVence:true},
        });
        const contrasenaValida = await bcrypt.compare(contrasena, usuario?.contrasena ?? HASH_RELLENO);
        const vigente = !!usuario?.tokenConfirmacionVence && usuario.tokenConfirmacionVence.getTime() > Date.now();
        // La condición sobre el token hace que sirva una sola vez y que un registro posterior lo invalide.
        const {affected} = usuario && vigente && contrasenaValida
            ? await this.usuarios.update({id:usuario.id, tokenConfirmacion}, {correoConfirmadoEn:new Date(), tokenConfirmacion:null, tokenConfirmacionVence:null})
            : {affected:0};
        if(!affected){
            throw new BadRequestException('El enlace no es válido o venció, o la contraseña no coincide');
        }
    }

    // Cuentas que nadie confirmó: se cuenta desde el último registro (consentimientoEn). El personal tiene el correo
    // confirmado y consentimientoEn en null, así que nunca entra.
    @Cron(CronExpression.EVERY_DAY_AT_4AM, {timeZone:'America/Santiago'})
    async borrarSinConfirmar():Promise<number>{
        try{
            const limite = new Date(Date.now() - DIAS_SIN_CONFIRMAR * 86_400_000);
            return (await this.usuarios.delete({correoConfirmadoEn:IsNull(), consentimientoEn:LessThan(limite)})).affected ?? 0;
        }catch(error){
            this.logger.error(`No se pudieron borrar las cuentas sin confirmar: ${(error as Error).message}`);
            return 0;
        }
    }

    // El nombre puede venir del formulario público, por eso en el saludo va solo nombreParaSaludo.
    private enviar(para:string, asunto:string, nombre:string, parrafos:string[]):void{
        const saludo = nombreParaSaludo(nombre);
        const texto = [saludo ? `Hola ${saludo}:` : 'Hola:', '', ...parrafos.flatMap((p) => [p, '']), 'Saludos,', 'Equipo Inmocap'].join('\n');
        void this.correoService.enviarDesdeWeb(para, asunto, texto);
    }

    emitirToken(usuario:{id:string, correo:string, rol:string}){
        return {access_token: this.generarToken(usuario.id, usuario.correo, usuario.rol).access_token};
    }

    // Anota el token como cerrado para que deje de servir aunque alguien lo haya copiado. Solo afecta a ese dispositivo.
    // Un token inválido o vencido ya no sirve, así que no hace falta anotarlo.
    async cerrarSesion(token:string | null):Promise<void>{
        if(!token) return;
        const payload = await this.jwtService.verifyAsync<{jti?:string, exp:number}>(token).catch(() => null);
        if(!payload?.jti) return;
        await this.sesionesCerradas.save({jti:payload.jti, venceEn:new Date(payload.exp * 1000)});
    }

    // Pasado su vencimiento el token ya no sirve, así que su fila se puede borrar.
    @Cron(CronExpression.EVERY_DAY_AT_4AM, {timeZone:'America/Santiago'})
    async limpiarSesionesCerradas():Promise<number>{
        try{
            return (await this.sesionesCerradas.delete({venceEn:LessThan(new Date())})).affected ?? 0;
        }catch(error){
            this.logger.error(`No se pudieron limpiar las sesiones cerradas: ${(error as Error).message}`);
            return 0;
        }
    }

    private registrarFallo(clave:string, ahora:number){
        // Limpia los registros vencidos para que el mapa no crezca con correos inventados.
        if(this.fallidos.size > 10_000){
            for(const [k, r] of this.fallidos) if(ahora - r.ultimo >= BLOQUEO_MS) this.fallidos.delete(k);
        }
        const intentos = (this.fallidos.get(clave)?.intentos ?? 0) + 1;
        this.fallidos.set(clave, {intentos, ultimo:ahora});
    }

    private generarToken(id:string, correo:string, rol:string){
        // jti identifica este token, para poder cerrar solo esta sesión.
        const payload = {
            sub:id,
            correo,
            rol,
            jti:randomUUID(),
        };
        return{
            access_token: this.jwtService.sign(payload),
            usuario:{id, correo, rol},
        };
    }
}