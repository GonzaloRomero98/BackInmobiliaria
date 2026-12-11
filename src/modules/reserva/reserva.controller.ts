import { Body, Controller, Param, ParseUUIDPipe, Patch, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { ReservaService } from "./reserva.service";
import { CrearReservaDto } from "./dto/crearReserva.dto";
import { CambiarEstadoReservaDto } from "./dto/cambiarEstadoReserva.dto";
import { JwtAuthGuard } from "../auth/guards/jwtAuth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorator/rol.decorator";
import { RolUsuario } from "../rol/rol.enum";

type RequestConUsuario = Request & {user:{id:string, correo:string, rol:string}};

@ApiTags('reservas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.SECRETARIO, RolUsuario.ADMIN)
@Controller('reservas')
export class ReservaController{
    constructor(private readonly reservaService:ReservaService){}

    // La auditoría guarda el lote y el modelo; si la reserva cayó en una solicitud nueva, es que era de otro modelo.
    @Post()
    async crear(@Body() dto:CrearReservaDto, @Req() req:RequestConUsuario, @Res({passthrough:true}) res:Response){
        const resultado = await this.reservaService.crear(dto, req.user.id);
        res.locals.auditoriaDetalle = {numero:resultado.reserva.lote, modelo:resultado.nombreModelo, otroModelo:resultado.idSolicitud !== dto.id_solicitud};
        return resultado;
    }

    @Patch(':id/estado')
    cambiarEstado(@Param('id', ParseUUIDPipe) id:string, @Body() dto:CambiarEstadoReservaDto){
        return this.reservaService.cambiarEstado(id, dto.estado);
    }

    // Solo ADMIN: es un hecho legal y financiero. La auditoría guarda la casa y el modelo, como al reservar.
    @Patch(':id/devolver')
    @Roles(RolUsuario.ADMIN)
    async devolver(@Param('id', ParseUUIDPipe) id:string, @Req() req:RequestConUsuario, @Res({passthrough:true}) res:Response){
        const reserva = await this.reservaService.devolver(id, req.user.id);
        res.locals.auditoriaDetalle = {numero:reserva.lote, modelo:reserva.solicitud.modeloCasa!.nombreModelo};
        return reserva;
    }
}
