import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { LocalService } from "./local.service";
import { CrearLocalDto } from "./dto/crearLocal.dto";
import { ActualizarLocalDto } from "./dto/actualizarLocal.dto";
import { CambiarEstadoLocalDto } from "./dto/cambiarEstadoLocal.dto";
import { JwtAuthGuard } from "../auth/guards/jwtAuth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorator/rol.decorator";
import { RolUsuario } from "../rol/rol.enum";

@ApiTags('locales')
@ApiBearerAuth()
@Controller()
export class LocalController{
    constructor(private readonly localService:LocalService){}

    @Get('proyectos/:id/locales')
    listarPublicos(@Param('id', new ParseUUIDPipe) id:string){
        return this.localService.listarPublicos(id);
    }

    @Post('proyectos/:id/locales')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    crear(@Param('id', new ParseUUIDPipe) id:string, @Body() dto:CrearLocalDto){
        return this.localService.crear(id, dto);
    }

    @Get('locales')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.SECRETARIO, RolUsuario.ADMIN)
    listar(@Query('id_proyecto', new ParseUUIDPipe({optional:true})) idProyecto?:string){
        return this.localService.listar(idProyecto);
    }

    @Patch('locales/:id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    actualizar(@Param('id', new ParseUUIDPipe) id:string, @Body() dto:ActualizarLocalDto){
        return this.localService.actualizar(id, dto);
    }

    // La auditoría guarda qué local (número y strip center) y a qué estado pasó.
    @Patch('locales/:id/estado')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.SECRETARIO, RolUsuario.ADMIN)
    async cambiarEstado(@Param('id', new ParseUUIDPipe) id:string, @Body() {estado}:CambiarEstadoLocalDto, @Res({passthrough:true}) res:Response){
        const local = await this.localService.cambiarEstado(id, estado);
        res.locals.auditoriaDetalle = {nombre:`${local.numero} · ${local.proyecto.nombre}`, estado};
        return local;
    }

    @Delete('locales/:id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    eliminar(@Param('id', new ParseUUIDPipe) id:string){
        return this.localService.eliminar(id);
    }
}
