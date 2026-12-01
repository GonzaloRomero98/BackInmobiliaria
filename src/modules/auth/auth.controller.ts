import { Body, Controller, HttpCode, Ip, Post, Req, Res, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AuthService, MENSAJE_REGISTRO } from "./auth.service";
import { LoginDto } from "./dto/login.dto";
import { ConfirmarCorreoDto, RegistroDto } from "./dto/registro.dto";
import { borrarCookieSesion, extraerToken, ponerCookieSesion } from "./cookie-sesion";
import { RegistroAbiertoGuard } from "./guards/registroAbierto.guard";

@ApiTags('auth')
@Controller('auth')

export class AuthController{
    constructor(private readonly authService: AuthService){}

    // Máximo 5 intentos por minuto por IP. El token va solo en la cookie HttpOnly, nunca en la respuesta.
    @Post('login')
    @Throttle({default:{limit:5, ttl:60_000}})
    async loginUsuario(@Body() loginDto: LoginDto, @Ip() ip: string, @Res({passthrough:true}) res: Response){
        const {access_token, usuario} = await this.authService.loginUsuario(loginDto, ip);
        ponerCookieSesion(res, access_token);
        return {usuario};
    }

    // Registro público de dueños: 3 por hora por IP y siempre la misma respuesta (ver AuthService.registrarPropietario).
    @Post('registro')
    @UseGuards(RegistroAbiertoGuard)
    @HttpCode(202)
    @Throttle({default:{limit:3, ttl:3_600_000}})
    async registro(@Body() dto: RegistroDto){
        await this.authService.registrarPropietario(dto);
        return {mensaje: MENSAJE_REGISTRO};
    }

    @Post('confirmar')
    @UseGuards(RegistroAbiertoGuard)
    @HttpCode(204)
    @Throttle({default:{limit:10, ttl:60_000}})
    confirmar(@Body() dto: ConfirmarCorreoDto){
        return this.authService.confirmarCorreo(dto);
    }

    // Sin guard, porque la sesión puede estar vencida y aun así hay que borrar la cookie.
    // La cookie se borra primero, así el navegador sale aunque falle el registro del token cerrado.
    @Post('logout')
    @HttpCode(204)
    async cerrarSesion(@Req() req: Request, @Res({passthrough:true}) res: Response){
        borrarCookieSesion(res);
        await this.authService.cerrarSesion(extraerToken(req));
    }
}
