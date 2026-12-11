import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager, FindOptionsWhere, In, QueryFailedError, Raw } from "typeorm";
import { EstadoArriendo, Unidad } from "./entities/unidad.entity";
import { Reserva } from "../reserva/entities/reserva.entity";
import { ESTADOS_ACTIVOS, EstadoReserva } from "../reserva/reserva.enum";
import { ModeloCasa } from "../modeloCasa/entities/modeloCasa.entity";
import { Proyecto } from "../proyecto/entities/proyecto.entity";
import { calcularEstado } from "../modeloCasa/modelo-casa.enum";
import { numerosDepto, ordenNatural, siguientesNumeros } from "./numeracion";

export type PedidoUnidades = {cantidad:number} | {pisoDesde:number, pisoHasta:number, terminacion:string};
export type EstadoUnidad = 'LIBRE' | 'RESERVADA' | 'VENDIDA' | 'EN_ARRIENDO' | 'ARRENDADA';
export type UnidadConEstado = {
    id:string, numero:string, piso:number | null, estado:EstadoUnidad, renta:number | null,
    modelo:{id:string, nombreModelo:string, tipoVivienda:string, activo:boolean},
};

export type ArriendoPublico = {id:string, numero:string, renta:number};

const MAXIMO_UNIDADES = 9999;
const INDICE_NUMERO = 'UQ_unidad_proyecto_numero';

// Si dos guardados pasan la revisión a la vez, el índice único rechaza el segundo: se responde igual que la revisión previa.
async function traduciendoDuplicado<T>(accion:() => Promise<T>):Promise<T>{
    try{
        return await accion();
    }catch(error){
        const bd = error instanceof QueryFailedError ? error.driverError as {code?:string, constraint?:string, detail?:string} : null;
        if(bd?.code === '23505' && bd.constraint === INDICE_NUMERO){
            const numero = /=\([^,]*, (.*)\) already exists/.exec(bd.detail ?? '')?.[1];
            throw new ConflictException(numero ? `El número ${numero} ya existe en este proyecto` : 'Ese número ya existe en este proyecto');
        }
        throw error;
    }
}

// Pisos de arriba hacia abajo; las unidades sin piso (casas) al final, en orden natural.
const porPisoYNumero = (a:UnidadConEstado, b:UnidadConEstado) => {
    if(a.piso !== b.piso && (a.piso === null || b.piso === null)){
        return a.piso === null ? 1 : -1;
    }
    return ((b.piso ?? 0) - (a.piso ?? 0)) || ordenNatural(a.numero, b.numero);
};

@Injectable()
export class UnidadService{
    constructor(private readonly dataSource:DataSource){}

    // Crea las unidades dentro de la transacción del llamador, que ya tiene el modelo bloqueado (con su proyecto cargado).
    // Usa modelo.unidades como el total actual y devuelve el total nuevo.
    async crearParaModelo(manager:EntityManager, modelo:ModeloCasa, pedido:PedidoUnidades):Promise<number>{
        const existentes = (await manager.find(Unidad, {select:{numero:true}, where:{proyecto:{id:modelo.proyecto.id}}})).map((u) => u.numero);
        const nuevas:{numero:string, piso:number | null}[] = 'cantidad' in pedido
            ? siguientesNumeros(existentes, pedido.cantidad).map((numero) => ({numero, piso:null}))
            : numerosDepto(pedido.pisoDesde, pedido.pisoHasta, pedido.terminacion);
        const total = modelo.unidades + nuevas.length;
        if(total > MAXIMO_UNIDADES){
            throw new BadRequestException(`Un modelo no puede tener más de ${MAXIMO_UNIDADES} unidades`);
        }
        const usados = new Set(existentes.map((numero) => numero.toLowerCase()));
        const repetida = nuevas.find(({numero}) => usados.has(numero.toLowerCase()));
        if(repetida){
            throw new ConflictException(`El número ${repetida.numero} ya existe en este proyecto`);
        }
        await traduciendoDuplicado(() => manager.insert(Unidad, nuevas.map((n) => ({
            modeloCasa:{id:modelo.id}, proyecto:{id:modelo.proyecto.id}, numero:n.numero, piso:n.piso,
        }))));
        await this.actualizarTotal(manager, modelo, total);
        return total;
    }

    // Las unidades cambian de proyecto junto con el modelo (el llamador lo bloquea y actualiza el modelo).
    async moverDeProyecto(manager:EntityManager, idModelo:string, idProyectoNuevo:string):Promise<void>{
        const propias = await manager.find(Unidad, {where:{modeloCasa:{id:idModelo}}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
        if(await manager.exists(Reserva, {where:{unidad:{modeloCasa:{id:idModelo}}, estado:In(ESTADOS_ACTIVOS)}})){
            throw new ConflictException('El modelo tiene unidades reservadas o vendidas y no se puede cambiar de proyecto');
        }
        const usados = new Set((await manager.find(Unidad, {select:{numero:true}, where:{proyecto:{id:idProyectoNuevo}}})).map((u) => u.numero.toLowerCase()));
        const choque = propias.find(({numero}) => usados.has(numero.toLowerCase()));
        if(choque){
            throw new ConflictException(`El número ${choque.numero} ya existe en el proyecto nuevo`);
        }
        await manager.update(Unidad, {id:In(propias.map((u) => u.id))}, {proyecto:{id:idProyectoNuevo}});
    }

    async listarDeModelo(idModelo:string):Promise<UnidadConEstado[]>{
        return this.listar({modeloCasa:{id:idModelo}});
    }

    // Todos los modelos del proyecto, también los despublicados: sus unidades reservadas no deben desaparecer.
    async listarDeProyecto(idProyecto:string):Promise<{planoUrl:string | null, unidades:UnidadConEstado[]}>{
        const proyecto = await this.dataSource.manager.findOne(Proyecto, {where:{id:idProyecto}, loadEagerRelations:false});
        if(!proyecto){
            throw new NotFoundException('El proyecto no fue encontrado');
        }
        return {planoUrl:proyecto.planoUrl, unidades:await this.listar({proyecto:{id:idProyecto}})};
    }

    // Lo único del arriendo que ve el público: las casas DISPONIBLE, sin ARRENDADA ni nada de su historial.
    // Una sola consulta para todos los modelos de la respuesta; los que no tienen casas quedan con [].
    async arriendosDisponibles(idsModelo:string[]):Promise<Map<string, ArriendoPublico[]>>{
        const porModelo = new Map<string, ArriendoPublico[]>(idsModelo.map((id) => [id, []]));
        if(idsModelo.length === 0) return porModelo;
        const unidades = await this.dataSource.manager.find(Unidad, {
            where:{modeloCasa:{id:In(idsModelo)}, arriendo:'DISPONIBLE'},
            select:{id:true, numero:true, renta:true, modeloCasa:{id:true}},
            relations:{modeloCasa:true}, loadEagerRelations:false,
        });
        unidades.sort((a, b) => ordenNatural(a.numero, b.numero));
        for(const u of unidades){
            porModelo.get(u.modeloCasa.id)?.push({id:u.id, numero:u.numero, renta:u.renta!});
        }
        return porModelo;
    }

    // Devuelve la lista actualizada del modelo para que el panel la muestre sin otra consulta.
    async agregar(idModelo:string, pedido:PedidoUnidades):Promise<UnidadConEstado[]>{
        await this.dataSource.transaction(async (manager) => {
            await this.bloquearModelo(manager, idModelo);
            // Ya bloqueado: se vuelve a leer con el proyecto, que el bloqueo no trae.
            const modelo = await manager.findOne(ModeloCasa, {where:{id:idModelo}, relations:{proyecto:true}, loadEagerRelations:false});
            await this.crearParaModelo(manager, modelo!, pedido);
        });
        return this.listarDeModelo(idModelo);
    }

    async actualizar(id:string, cambios:{numero?:string, piso?:number | null}):Promise<Unidad>{
        return this.dataSource.transaction(async (manager) => {
            const {modeloCasa, proyecto} = await this.cargarUnidad(manager, id);
            await this.bloquearModelo(manager, modeloCasa.id);
            const unidad = await manager.findOne(Unidad, {where:{id}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
            if(!unidad){
                throw new NotFoundException('La unidad no fue encontrada');
            }
            if(cambios.numero !== undefined && cambios.numero !== unidad.numero){
                // Sin distinguir mayúsculas, igual que el índice único.
                const otra = await manager.findOne(Unidad, {
                    where:{proyecto:{id:proyecto.id}, numero:Raw((columna) => `LOWER(${columna}) = LOWER(:numero)`, {numero:cambios.numero})},
                    loadEagerRelations:false,
                });
                if(otra && otra.id !== id){
                    throw new ConflictException(`El número ${cambios.numero} ya existe en este proyecto`);
                }
                unidad.numero = cambios.numero;
            }
            if(cambios.piso !== undefined){
                unidad.piso = cambios.piso;
            }
            return traduciendoDuplicado(() => manager.save(Unidad, unidad));
        });
    }

    async eliminar(id:string):Promise<void>{
        await this.dataSource.transaction(async (manager) => {
            const {modeloCasa} = await this.cargarUnidad(manager, id);
            const modelo = await this.bloquearModelo(manager, modeloCasa.id);
            const unidad = await manager.findOne(Unidad, {where:{id}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
            if(!unidad){
                throw new NotFoundException('La unidad no fue encontrada');
            }
            // Una casa en arriendo también se saca primero: así unidades_arriendo no queda con una unidad que ya no existe.
            if(unidad.arriendo || await manager.exists(Reserva, {where:{unidad:{id}, estado:In(ESTADOS_ACTIVOS)}})){
                throw new ConflictException('Solo se borran unidades libres');
            }
            if(modelo.unidades <= 1){
                throw new ConflictException('Un modelo necesita al menos una unidad. Para retirarlo, despublícalo.');
            }
            await manager.delete(Unidad, id);
            await this.actualizarTotal(manager, modelo, modelo.unidades - 1);
        });
    }

    // Una casa libre pasa a DISPONIBLE; si ya está en arriendo solo cambia la renta (cambioRenta lo usa la auditoría).
    async fijarArriendo(id:string, renta:number):Promise<UnidadConEstado & {cambioRenta:boolean}>{
        const cambioRenta = await this.dataSource.transaction(async (manager) => {
            const {modelo, unidad} = await this.bloquearConModelo(manager, id);
            if(await manager.exists(Reserva, {where:{unidad:{id}, estado:In(ESTADOS_ACTIVOS)}})){
                throw new ConflictException('Esa casa está reservada o vendida');
            }
            if(unidad.arriendo){
                await manager.update(Unidad, id, {renta});
                return true;
            }
            await manager.update(Unidad, id, {arriendo:'DISPONIBLE', renta});
            await manager.update(ModeloCasa, modelo.id, {unidadesArriendo:modelo.unidadesArriendo + 1});
            await this.recalcularModelo(manager, modelo.id);
            return false;
        });
        return {...await this.unidadConEstado(id), cambioRenta};
    }

    // De cualquier estado de arriendo vuelve a LIBRE, a la venta.
    async sacarDelArriendo(id:string):Promise<UnidadConEstado>{
        await this.dataSource.transaction(async (manager) => {
            const {modelo, unidad} = await this.bloquearConModelo(manager, id);
            this.exigirEnArriendo(unidad);
            await manager.update(Unidad, id, {arriendo:null, renta:null});
            await manager.update(ModeloCasa, modelo.id, {unidadesArriendo:modelo.unidadesArriendo - 1});
            await this.recalcularModelo(manager, modelo.id);
        });
        return this.unidadConEstado(id);
    }

    async cambiarEstadoArriendo(id:string, estado:EstadoArriendo):Promise<UnidadConEstado>{
        await this.dataSource.transaction(async (manager) => {
            const {modelo, unidad} = await this.bloquearConModelo(manager, id);
            this.exigirEnArriendo(unidad);
            if(unidad.arriendo === estado){
                throw new ConflictException(estado === 'ARRENDADA' ? 'La casa ya está arrendada' : 'La casa ya está disponible');
            }
            await manager.update(Unidad, id, {arriendo:estado});
            await this.recalcularModelo(manager, modelo.id);
        });
        return this.unidadConEstado(id);
    }

    private exigirEnArriendo(unidad:Unidad):void{
        if(!unidad.arriendo){
            throw new ConflictException('Esa casa no está en arriendo');
        }
    }

    private async unidadConEstado(id:string):Promise<UnidadConEstado>{
        return (await this.listar({id}))[0];
    }

    // Modelo y después unidad, y el estado de la unidad se lee ya bloqueada.
    private async bloquearConModelo(manager:EntityManager, id:string):Promise<{modelo:ModeloCasa, unidad:Unidad}>{
        const {modeloCasa} = await this.cargarUnidad(manager, id);
        const modelo = await this.bloquearModelo(manager, modeloCasa.id);
        const unidad = await manager.findOne(Unidad, {where:{id}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
        if(!unidad){
            throw new NotFoundException('La unidad no fue encontrada');
        }
        return {modelo, unidad};
    }

    private async listar(donde:FindOptionsWhere<Unidad>):Promise<UnidadConEstado[]>{
        const {manager} = this.dataSource;
        const [unidades, reservas] = await Promise.all([
            manager.find(Unidad, {where:donde, relations:{modeloCasa:true}, loadEagerRelations:false}),
            manager.find(Reserva, {where:{unidad:donde, estado:In(ESTADOS_ACTIVOS)}, relations:{unidad:true}, loadEagerRelations:false}),
        ]);
        const ocupadas = new Map(reservas.map((r) => [r.unidad!.id, r.estado === EstadoReserva.VENDIDA ? 'VENDIDA' as const : 'RESERVADA' as const]));
        return unidades.map((u) => ({
            id:u.id, numero:u.numero, piso:u.piso, renta:u.renta,
            estado:ocupadas.get(u.id) ?? (u.arriendo ? (u.arriendo === 'ARRENDADA' ? 'ARRENDADA' as const : 'EN_ARRIENDO' as const) : 'LIBRE' as const),
            modelo:{id:u.modeloCasa.id, nombreModelo:u.modeloCasa.nombreModelo, tipoVivienda:u.modeloCasa.tipoVivienda, activo:u.modeloCasa.activo},
        })).sort(porPisoYNumero);
    }

    private async cargarUnidad(manager:EntityManager, id:string):Promise<Unidad>{
        const unidad = await manager.findOne(Unidad, {where:{id}, relations:{modeloCasa:true, proyecto:true}, loadEagerRelations:false});
        if(!unidad){
            throw new NotFoundException('La unidad no fue encontrada');
        }
        return unidad;
    }

    // Primero el modelo y después la unidad, igual que las reservas. Sin relaciones eager, porque Postgres no permite FOR UPDATE sobre un LEFT JOIN.
    private async bloquearModelo(manager:EntityManager, id:string):Promise<ModeloCasa>{
        const modelo = await manager.findOne(ModeloCasa, {where:{id}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
        if(!modelo){
            throw new NotFoundException('No se encontró el modelo');
        }
        return modelo;
    }

    private async actualizarTotal(manager:EntityManager, modelo:ModeloCasa, total:number):Promise<void>{
        await manager.update(ModeloCasa, modelo.id, {unidades:total});
        await this.recalcularModelo(manager, modelo.id);
    }

    // Guarda el estado del modelo según sus contadores y sus casas disponibles para arrendar. Lo llama quien acaba de
    // mover contadores, con el modelo ya bloqueado. Lee dentro de la misma transacción, así ve los contadores recién escritos.
    async recalcularModelo(manager:EntityManager, idModelo:string):Promise<void>{
        const modelo = await manager.findOne(ModeloCasa, {where:{id:idModelo}, loadEagerRelations:false});
        if(!modelo){
            throw new NotFoundException('No se encontró el modelo');
        }
        const arriendoDisponibles = await manager.count(Unidad, {where:{modeloCasa:{id:idModelo}, arriendo:'DISPONIBLE'}});
        await manager.update(ModeloCasa, idModelo, {
            estado:calcularEstado(modelo.unidades, modelo.unidadesReservadas, modelo.unidadesVendidas, modelo.unidadesArriendo, arriendoDisponibles),
        });
    }
}
