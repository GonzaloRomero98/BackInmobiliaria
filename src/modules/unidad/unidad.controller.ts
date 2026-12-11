import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { UnidadService } from "./unidad.service";
import { AgregarUnidadesDto, aPedido } from "./dto/agregarUnidades.dto";
import { ActualizarUnidadDto } from "./dto/actualizarUnidad.dto";
import { FijarArriendoDto } from "./dto/fijarArriendo.dto";
import { CambiarEstadoArriendoDto } from "./dto/cambiarEstadoArriendo.dto";
import { JwtAuthGuard } from "../auth/guards/jwtAuth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorator/rol.decorator";
import { RolUsuario } from "../rol/rol.enum";

@ApiTags('unidades')
@ApiBearerAuth()
@Controller()
export class UnidadController{
    constructor(private readonly unidadService:UnidadService){}

    @Get('proyectos/:id/unidades')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.SECRETARIO, RolUsuario.ADMIN)
    listarDeProyecto(@Param('id', new ParseUUIDPipe) id:string){
        return this.unidadService.listarDeProyecto(id);
    }

    @Get('modeloCasa/admin/:id/unidades')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    listarDeModelo(@Param('id', new ParseUUIDPipe) id:string){
        return this.unidadService.listarDeModelo(id);
    }

    @Post('modeloCasa/admin/:id/unidades')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    // La auditoría guarda cuántas unidades se agregaron y a qué modelo.
    async agregar(@Param('id', new ParseUUIDPipe) id:string, @Body() dto:AgregarUnidadesDto, @Res({passthrough:true}) res:Response){
        const pedido = aPedido(dto);
        const unidades = await this.unidadService.agregar(id, pedido);
        const cantidad = 'cantidad' in pedido ? pedido.cantidad : pedido.pisoHasta - pedido.pisoDesde + 1;
        res.locals.auditoriaDetalle = {cantidad, modelo:unidades[0].modelo.nombreModelo};
        return unidades;
    }

    @Patch('unidades/:id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    actualizar(@Param('id', new ParseUUIDPipe) id:string, @Body() dto:ActualizarUnidadDto){
        return this.unidadService.actualizar(id, dto);
    }

    @Delete('unidades/:id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    eliminar(@Param('id', new ParseUUIDPipe) id:string){
        return this.unidadService.eliminar(id);
    }

    // La auditoría guarda el número de la casa y si solo se cambió la renta. El indicador no sale en la respuesta.
    @Patch('unidades/:id/arriendo')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    async fijarArriendo(@Param('id', new ParseUUIDPipe) id:string, @Body() {renta}:FijarArriendoDto, @Res({passthrough:true}) res:Response){
        const {cambioRenta, ...unidad} = await this.unidadService.fijarArriendo(id, renta);
        res.locals.auditoriaDetalle = {numero:unidad.numero, cambioRenta};
        return unidad;
    }

    @Delete('unidades/:id/arriendo')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.ADMIN)
    async sacarDelArriendo(@Param('id', new ParseUUIDPipe) id:string, @Res({passthrough:true}) res:Response){
        const unidad = await this.unidadService.sacarDelArriendo(id);
        res.locals.auditoriaDetalle = {numero:unidad.numero};
        return unidad;
    }

    // El ejecutivo también marca la casa arrendada, igual que los locales.
    @Patch('unidades/:id/arriendo/estado')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles(RolUsuario.SECRETARIO, RolUsuario.ADMIN)
    async cambiarEstadoArriendo(@Param('id', new ParseUUIDPipe) id:string, @Body() {estado}:CambiarEstadoArriendoDto, @Res({passthrough:true}) res:Response){
        const unidad = await this.unidadService.cambiarEstadoArriendo(id, estado);
        res.locals.auditoriaDetalle = {numero:unidad.numero, estado};
        return unidad;
    }
}
