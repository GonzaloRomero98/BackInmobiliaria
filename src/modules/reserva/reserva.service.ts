import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager, In, QueryFailedError } from "typeorm";
import { Reserva } from "./entities/reserva.entity";
import { Solicitud } from "../solicitud/entities/solicitud.entity";
import { ModeloCasa } from "../modeloCasa/entities/modeloCasa.entity";
import { Unidad } from "../unidad/entities/unidad.entity";
import { NotaSolicitud } from "../solicitud/entities/notaSolicitud.entity";
import { UnidadService } from "../unidad/unidad.service";
import { CrearReservaDto } from "./dto/crearReserva.dto";
import { MotivoDescarte } from "../solicitud/solicitud.enum";
import { ESTADOS_ACTIVOS, EstadoReserva } from "./reserva.enum";

const INDICE_UNIDAD_ACTIVA = 'UQ_reserva_unidad_activa';
const UNIDAD_OCUPADA = 'Esa unidad ya fue reservada';

@Injectable()
export class ReservaService{
    constructor(private readonly dataSource:DataSource, private readonly unidadService:UnidadService){}

    async crear(dto:CrearReservaDto, idUsuario:string):Promise<{reserva:Reserva, idSolicitud:string, nombreModelo:string}>{
        return this.dataSource.transaction(async (manager) => {
            const solicitud = await manager.findOne(Solicitud, {where:{id:dto.id_solicitud}, relations:{modeloCasa:{proyecto:true}, unidad:true}});
            if(!solicitud){
                throw new NotFoundException('Solicitud no encontrada');
            }
            if(!solicitud.modeloCasa){
                throw new BadRequestException('Los locales no se reservan; márcalo arrendado en Locales');
            }
            if(solicitud.unidad){
                throw new BadRequestException('Las consultas de arriendo no se reservan: marca la casa arrendada');
            }
            if(solicitud.descartadoEn){
                throw new ConflictException('Reactiva la solicitud antes de reservar');
            }

            const unidad = await manager.findOne(Unidad, {where:{id:dto.id_unidad}, relations:{modeloCasa:true, proyecto:true}, loadEagerRelations:false});
            if(!unidad){
                throw new NotFoundException('Unidad no encontrada');
            }
            if(unidad.proyecto.id !== solicitud.modeloCasa.proyecto.id){
                throw new BadRequestException('Ese lote no es de este proyecto');
            }
            const otroModelo = unidad.modeloCasa.id !== solicitud.modeloCasa.id;
            if(otroModelo && !dto.otroModelo){
                throw new ConflictException({codigo:'OTRO_MODELO', message:`El lote ${unidad.numero} es del modelo ${unidad.modeloCasa.nombreModelo}`, modelo:{id:unidad.modeloCasa.id, nombreModelo:unidad.modeloCasa.nombreModelo}});
            }
            if(otroModelo && (!unidad.modeloCasa.activo || !unidad.proyecto.activo)){
                throw new BadRequestException('Ese modelo está en borrador');
            }

            // Primero el modelo y después la unidad, el mismo orden de todas las operaciones. Con el modelo bloqueado,
            // dos reservas para la misma solicitud no pasan al mismo tiempo. Con otro modelo se bloquea el de la unidad:
            // los contadores del modelo original no cambian.
            const modelo = await this.bloquearModelo(manager, unidad.modeloCasa.id);
            // Con otro modelo la reserva queda en una solicitud nueva, así que la reserva de la original no importa.
            if(!otroModelo && await manager.exists(Reserva, {where:{solicitud:{id:solicitud.id}, estado:In(ESTADOS_ACTIVOS)}})){
                throw new ConflictException('La solicitud ya tiene una reserva activa');
            }
            // Sin relaciones eager, igual que el modelo: FOR UPDATE no se lleva con un LEFT JOIN.
            const bloqueada = await manager.findOne(Unidad, {where:{id:unidad.id}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
            if(!bloqueada){
                throw new NotFoundException('Unidad no encontrada');
            }
            // Se lee ya bloqueada: una casa en arriendo no está a la venta, así que no se reserva.
            if(bloqueada.arriendo){
                throw new ConflictException('Esa casa está en arriendo');
            }
            if(await manager.exists(Reserva, {where:{unidad:{id:unidad.id}, estado:In(ESTADOS_ACTIVOS)}})){
                throw new ConflictException(UNIDAD_OCUPADA);
            }
            // Los contadores pueden estar desfasados: la unidad está libre, pero si dicen que no hay cupo se respeta como siempre.
            if(modelo.unidades - modelo.unidadesReservadas - modelo.unidadesVendidas <= 0){
                throw new ConflictException('No quedan unidades de este modelo');
            }

            const destino = otroModelo ? await this.crearSolicitudOtroModelo(manager, solicitud, unidad) : solicitud;
            const reserva = await this.guardarReserva(manager, {solicitud:destino, unidad, rut:dto.rut, estado:EstadoReserva.RESERVADA});
            await manager.update(ModeloCasa, modelo.id, {unidadesReservadas:modelo.unidadesReservadas + 1});
            await this.unidadService.recalcularModelo(manager, modelo.id);
            if(otroModelo){
                await this.anotarCambioDeModelo(manager, solicitud, destino, unidad, idUsuario);
            }
            // Solo el número del lote, sin el modelo y el proyecto anidados de la unidad.
            reserva.unidad = {id:unidad.id, numero:unidad.numero} as Unidad;
            reserva.lote = unidad.numero;
            return {reserva, idSolicitud:destino.id, nombreModelo:unidad.modeloCasa.nombreModelo};
        });
    }

    async cambiarEstado(id:string, estado:EstadoReserva):Promise<Reserva>{
        return this.dataSource.transaction(async (manager) => {
            const reserva = await manager.findOne(Reserva, {where:{id}, relations:{solicitud:{modeloCasa:true}}});
            if(!reserva){
                throw new NotFoundException('Reserva no encontrada');
            }

            // El estado se vuelve a leer con el modelo bloqueado, porque otra transacción pudo cerrarla mientras tanto.
            // Solo hay reservas de modelos: crear rechaza las solicitudes de locales.
            const modelo = await this.bloquearModelo(manager, reserva.solicitud.modeloCasa!.id);
            const actual = await manager.findOne(Reserva, {where:{id}, loadEagerRelations:false});
            if(actual?.estado !== EstadoReserva.RESERVADA || estado === EstadoReserva.RESERVADA){
                throw new BadRequestException('Esta reserva ya está vendida o anulada y no se puede cambiar.');
            }
            await manager.update(ModeloCasa, modelo.id, {
                unidadesReservadas:modelo.unidadesReservadas - 1,
                unidadesVendidas:modelo.unidadesVendidas + (estado === EstadoReserva.VENDIDA ? 1 : 0),
            });
            await this.unidadService.recalcularModelo(manager, modelo.id);

            reserva.estado = estado;
            return manager.save(Reserva, reserva);
        });
    }

    // Una venta que no se pagó vuelve a quedar libre. La reserva y la solicitud se conservan como historial.
    async devolver(id:string, idUsuario:string):Promise<Reserva>{
        return this.dataSource.transaction(async (manager) => {
            const reserva = await manager.findOne(Reserva, {where:{id}, relations:{solicitud:{modeloCasa:true}, unidad:true}, loadEagerRelations:false});
            if(!reserva){
                throw new NotFoundException('Reserva no encontrada');
            }

            // Con el modelo bloqueado se vuelve a leer el estado: si otra devolución llegó primero, esta ya no baja el contador.
            const modelo = await this.bloquearModelo(manager, reserva.solicitud.modeloCasa!.id);
            const actual = await manager.findOne(Reserva, {where:{id}, loadEagerRelations:false});
            if(actual?.estado !== EstadoReserva.VENDIDA){
                throw new ConflictException('Solo una venta se puede marcar devuelta');
            }
            await manager.update(ModeloCasa, modelo.id, {unidadesVendidas:modelo.unidadesVendidas - 1});
            await this.unidadService.recalcularModelo(manager, modelo.id);

            const {solicitud} = reserva;
            // Si ya estaba descartada, se deja como está.
            if(!solicitud.descartadoEn){
                await manager.update(Solicitud, solicitud.id, {
                    descartadoEn:new Date(), motivoDescarte:MotivoDescarte.DEVUELTA, motivoDescarteDetalle:null, proximoContacto:null,
                });
            }
            await manager.insert(NotaSolicitud, {
                texto:reserva.unidad ? `Casa ${reserva.unidad.numero} devuelta por no pago` : 'Venta devuelta por no pago',
                solicitud:{id:solicitud.id}, usuario:{id:idUsuario},
            });

            reserva.estado = EstadoReserva.DEVUELTA;
            await manager.save(Reserva, reserva);
            // El controlador deja el número en la auditoría; se asigna aquí por si el AfterLoad no corrió con la relación.
            reserva.lote = reserva.unidad?.numero ?? null;
            return reserva;
        });
    }

    // Copia los datos del cliente a una solicitud del otro modelo, dentro de la transacción de la reserva.
    private crearSolicitudOtroModelo(manager:EntityManager, original:Solicitud, unidad:Unidad):Promise<Solicitud>{
        return manager.save(Solicitud, {
            nombre:original.nombre, apellido:original.apellido, correo:original.correo, celular:original.celular,
            consentimientoEn:original.consentimientoEn, origen:original.origen, contactado:true,
            mensaje:null, visitaPreferida:null, visitaEstado:null, proximoContacto:null, modeloCasa:unidad.modeloCasa,
        });
    }

    // Una nota en cada solicitud, firmada por el usuario del panel y con el id de la otra para que el panel enlace.
    private async anotarCambioDeModelo(manager:EntityManager, original:Solicitud, nueva:Solicitud, unidad:Unidad, idUsuario:string):Promise<void>{
        await manager.insert(NotaSolicitud, [
            {texto:`Reservó el lote ${unidad.numero} del modelo ${unidad.modeloCasa.nombreModelo} en otra solicitud`, solicitud:{id:original.id}, usuario:{id:idUsuario}, solicitudRelacionada:{id:nueva.id}},
            {texto:`Creada desde la solicitud por ${original.modeloCasa!.nombreModelo} al reservar el lote ${unidad.numero}`, solicitud:{id:nueva.id}, usuario:{id:idUsuario}, solicitudRelacionada:{id:original.id}},
        ]);
    }

    // Si dos reservas pasan la revisión a la vez, el índice único parcial rechaza la segunda: se responde igual que la revisión.
    private async guardarReserva(manager:EntityManager, datos:Partial<Reserva>):Promise<Reserva>{
        try{
            return await manager.save(Reserva, datos);
        }catch(error){
            const bd = error instanceof QueryFailedError ? error.driverError as {code?:string, constraint?:string} : null;
            if(bd?.code === '23505' && bd.constraint === INDICE_UNIDAD_ACTIVA){
                throw new ConflictException(UNIDAD_OCUPADA);
            }
            throw error;
        }
    }

    // Sin relaciones eager, porque Postgres no permite FOR UPDATE sobre el lado nulo de un LEFT JOIN.
    private async bloquearModelo(manager:EntityManager, id:string):Promise<ModeloCasa>{
        const modelo = await manager.findOne(ModeloCasa, {where:{id}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
        if(!modelo){
            throw new NotFoundException('No se encontró el modelo');
        }
        return modelo;
    }
}
