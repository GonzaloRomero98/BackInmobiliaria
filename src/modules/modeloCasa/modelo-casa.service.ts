import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { ModeloCasa } from "./entities/modeloCasa.entity";
import { Between, FindOperator, FindOptionsOrder, FindOptionsWhere, In, LessThanOrEqual, MoreThanOrEqual, Raw, Repository } from "typeorm";
import { Proyecto } from "../proyecto/entities/proyecto.entity";
import { CrearModeloCasaDto } from "./dto/CrearModeloCasa.dto";
import { Caracteristica } from "../caracteristicas/entities/caracteristica.entity";
import { GaleriaModeloCasa } from "./entities/galeriaModeloCasa.entity";
import { AgregarFotoDto } from "./dto/agregarFoto.dto";
import { ActualizarModeloCasaDto } from "./dto/actualizarModeloCasa.dto";
import { FiltrosModeloCasaDto, OrdenModelo } from "./dto/filtrosModeloCasa.dto";
import { EstadoModelo, Moneda, TipoOperacion, TipoVivienda } from "./modelo-casa.enum";
import { Unidad } from "../unidad/entities/unidad.entity";
import { Solicitud } from "../solicitud/entities/solicitud.entity";
import { S3Service } from "../s3/s3.service";
import { NormativaProyecto } from "../proyecto/entities/normativaProyecto.entity";
import { ExcesoNormativa, excesoDeNormativa } from "./normativa";
import { ArriendoPublico, PedidoUnidades, UnidadService } from "../unidad/unidad.service";
import { aPedido } from "../unidad/dto/agregarUnidades.dto";

const ORDEN: Record<OrdenModelo, FindOptionsOrder<ModeloCasa>> = {
    precio_asc: {precio:'ASC'},
    precio_desc: {precio:'DESC'},
    superficie_desc: {superficieConstruida:'DESC'},
    recientes: {creadoEn:'DESC'},
};

function rango(min?:number, max?:number){
    if(min !== undefined && max !== undefined) return Between(min, max);
    if(min !== undefined) return MoreThanOrEqual(min);
    if(max !== undefined) return LessThanOrEqual(max);
    return undefined;
}

// Precio que paga el comprador: el de lista menos el descuento del modelo.
export const precioFinal = (m:Pick<ModeloCasa, 'precio' | 'descuentoPct'>) => Number(m.precio) * (1 - (m.descuentoPct ?? 0) / 100);

// Mismo cálculo que precioFinal, en SQL. Raw recibe la ruta de la propiedad (Alias.precio), que TypeORM traduce a columna después: el descuento se nombra igual, Alias.descuentoPct.
function rangoPrecioFinal(min?:number, max?:number){
    if(min === undefined && max === undefined) return undefined;
    return Raw((precio) => {
        const final = `${precio} * (1 - COALESCE(${precio.replace(/\.precio$/, '.descuentoPct')}, 0) / 100.0)`;
        return [min !== undefined && `${final} >= :precioMin`, max !== undefined && `${final} <= :precioMax`].filter(Boolean).join(' AND ');
    }, {precioMin:min, precioMax:max});
}

// Los beneficios son de la venta: si el modelo es (o pasa a) arriendo se borran.
function sinBeneficiosEnArriendo(modelo:ModeloCasa){
    if(modelo.tipoOperacion !== TipoOperacion.ARRIENDO) return;
    modelo.descuentoPct = null;
    modelo.pieCuotas = null;
    modelo.prestamoPiePct = null;
}

@Injectable()
export class ModeloCasaService{
    constructor(
        @InjectRepository(ModeloCasa)
        private readonly modeloCasaRepository: Repository<ModeloCasa>,
        @InjectRepository(Proyecto)
        private readonly proyectoRepository: Repository<Proyecto>,
        @InjectRepository(Caracteristica)
        private readonly caracteristicaRepository: Repository<Caracteristica>,
        @InjectRepository(GaleriaModeloCasa)
        private readonly galeriaRepository: Repository<GaleriaModeloCasa>,
        @InjectRepository(NormativaProyecto)
        private readonly normativaRepository: Repository<NormativaProyecto>,
        private readonly s3Service: S3Service,
        private readonly unidadService: UnidadService,
        private readonly logger: Logger,
    ){}

    async crearModeloCasa(crearModeloCasaDto:CrearModeloCasaDto):Promise<ModeloCasa>{
        this.exigirArchivos(crearModeloCasaDto);
        const pedido = this.pedirUnidades(crearModeloCasaDto);
        const proyecto = await this.buscarProyectoDeViviendas(crearModeloCasaDto.id_proyecto);

        const modeloCasa = new ModeloCasa();
            modeloCasa.proyecto = proyecto;
            modeloCasa.nombreModelo = crearModeloCasaDto.nombreModelo;
            modeloCasa.tipoOperacion = crearModeloCasaDto.tipoOperacion;
            modeloCasa.dormitorios = crearModeloCasaDto.dormitorios;
            modeloCasa.banos = crearModeloCasaDto.banos;
            modeloCasa.estacionamientos = crearModeloCasaDto.estacionamiento;
            modeloCasa.mascotas = crearModeloCasaDto.mascotas;
            modeloCasa.superficieConstruida = crearModeloCasaDto.superficieConstruida;
            modeloCasa.tipoVivienda = crearModeloCasaDto.tipoVivienda ?? TipoVivienda.CASA;
            modeloCasa.superficieTerreno = crearModeloCasaDto.superficieTerreno ?? null;
            modeloCasa.precio = crearModeloCasaDto.precio;
            modeloCasa.moneda = crearModeloCasaDto.moneda;
            modeloCasa.gastosComunes = crearModeloCasaDto.gastosComunes ?? null;
            modeloCasa.modelo3dUrl = crearModeloCasaDto.modelo3dUrl ?? null;
            modeloCasa.planoUrl = crearModeloCasaDto.planoUrl ?? null;
            modeloCasa.camara3d = crearModeloCasaDto.camara3d ?? null;
            modeloCasa.camaraObjetivo = crearModeloCasaDto.camaraObjetivo ?? null;
            modeloCasa.subsidios = crearModeloCasaDto.subsidios ?? [];
            modeloCasa.bono = crearModeloCasaDto.bono?.trim() || null;
            modeloCasa.descuentoPct = crearModeloCasaDto.descuentoPct ?? null;
            modeloCasa.pieCuotas = crearModeloCasaDto.pieCuotas ?? null;
            modeloCasa.prestamoPiePct = crearModeloCasaDto.prestamoPiePct ?? null;
            modeloCasa.imgPrincipal = crearModeloCasaDto.imgPrincipal;
            modeloCasa.caracteristicas = await this.buscarCaracteristicas(crearModeloCasaDto.caracteristicasID);
            // Nace sin unidades: crearParaModelo las crea y deja el total y el estado guardados.
            modeloCasa.unidades = 0;
            modeloCasa.unidadesReservadas = 0;
            modeloCasa.unidadesVendidas = 0;
            modeloCasa.unidadesArriendo = 0;
            modeloCasa.estado = EstadoModelo.DISPONIBLE;
            modeloCasa.activo = crearModeloCasaDto.activo ?? true;
        this.exigirTerrenoEnCasas(modeloCasa);
        sinBeneficiosEnArriendo(modeloCasa);
        await this.exigirConfirmacionNormativa(modeloCasa, crearModeloCasaDto.confirmarExceso);

        if(await this.buscarPorNombre(modeloCasa.nombreModelo)){
            throw new ConflictException("Ya existe un modelo con ese nombre. Elige otro.")
        }

        // El modelo y sus unidades se guardan juntos: si algo falla no queda un modelo sin unidades.
        return this.modeloCasaRepository.manager.transaction(async (manager) => {
            const guardado = await manager.save(ModeloCasa, modeloCasa);
            guardado.unidades = await this.unidadService.crearParaModelo(manager, guardado, pedido);
            return guardado;
        });
    }

    // Casa: cantidad (1 por defecto). Departamento: pisos y terminación, sin cantidad.
    private pedirUnidades(dto:CrearModeloCasaDto):PedidoUnidades{
        const esDepartamento = dto.tipoVivienda === TipoVivienda.DEPARTAMENTO;
        const pedido = aPedido({
            cantidad: esDepartamento ? dto.unidades : dto.unidades ?? 1,
            pisoDesde: dto.pisoDesde, pisoHasta: dto.pisoHasta, terminacion: dto.terminacion,
        });
        if(esDepartamento && 'cantidad' in pedido){
            throw new BadRequestException('Un departamento necesita piso desde, piso hasta y terminación');
        }
        return pedido;
    }

    async actualizarModeloCasa(id:string, actualizarModeloCasaDto:ActualizarModeloCasaDto):Promise<ModeloCasa>{
        const modelo = await this.obtenerModeloAdmin(id);
        const {id_proyecto, estacionamiento, caracteristicasID, confirmarExceso, ...cambios} = actualizarModeloCasaDto;
        this.exigirArchivos(cambios, modelo);
        const modeloAnterior = modelo.modelo3dUrl;

        let proyectoNuevo:string | null = null;
        if(id_proyecto !== undefined){
            const proyecto = await this.buscarProyectoDeViviendas(id_proyecto);
            if(proyecto.id !== modelo.proyecto.id){
                proyectoNuevo = proyecto.id;
            }
            modelo.proyecto = proyecto;
        }
        if(estacionamiento !== undefined) modelo.estacionamientos = estacionamiento;
        if(caracteristicasID !== undefined) modelo.caracteristicas = await this.buscarCaracteristicas(caracteristicasID);

        if(cambios.nombreModelo !== undefined && cambios.nombreModelo !== modelo.nombreModelo){
            // Si solo cambian mayúsculas ("casa a" -> "Casa A") la búsqueda encuentra al mismo modelo, y eso está permitido.
            const existeCasa = await this.buscarPorNombre(cambios.nombreModelo);
            if(existeCasa && existeCasa.id !== id){
                throw new ConflictException("Ya existe un modelo con ese nombre. Elige otro.");
            }
        }

        Object.assign(modelo, cambios);
        if(cambios.bono !== undefined) modelo.bono = cambios.bono?.trim() || null;
        this.exigirTerrenoEnCasas(modelo);
        sinBeneficiosEnArriendo(modelo);
        await this.exigirConfirmacionNormativa(modelo, confirmarExceso);

        const guardado = await this.modeloCasaRepository.manager.transaction(async (manager) => {
            const actual = await manager.findOne(ModeloCasa, {where:{id}, lock:{mode:'pessimistic_write'}, loadEagerRelations:false});
            if(!actual){
                throw new NotFoundException('No se encontró el modelo');
            }
            // Los totales cambian desde Unidades y Reservas: se toman de la fila bloqueada para no pisarlos con datos viejos.
            modelo.unidades = actual.unidades;
            modelo.unidadesReservadas = actual.unidadesReservadas;
            modelo.unidadesVendidas = actual.unidadesVendidas;
            modelo.unidadesArriendo = actual.unidadesArriendo;
            if(proyectoNuevo !== null){
                await this.unidadService.moverDeProyecto(manager, id, proyectoNuevo);
            }
            // El estado también viene de la fila bloqueada: depende de las casas en arriendo y editar no mueve contadores.
            modelo.estado = actual.estado;
            return manager.save(ModeloCasa, modelo);
        });
        if(modeloAnterior && modeloAnterior !== guardado.modelo3dUrl){
            await this.borrarModelo3dSinUso(modeloAnterior);
        }
        return guardado;
    }

    // La imagen principal y el plano van a modelosImagenes, y el 3D a modelos3D (las carpetas que usa el formulario).
    // Al editar se pasa el modelo guardado, para aceptar las URLs que no cambiaron.
    private exigirArchivos(datos:{imgPrincipal?:string, planoUrl?:string | null, modelo3dUrl?:string | null}, guardado?:ModeloCasa){
        this.s3Service.exigirArchivo(datos.imgPrincipal, 'modelosImagenes', guardado?.imgPrincipal);
        this.s3Service.exigirArchivo(datos.planoUrl, 'modelosImagenes', guardado?.planoUrl);
        this.s3Service.exigirArchivo(datos.modelo3dUrl, 'modelos3D', guardado?.modelo3dUrl);
    }

    // Se avisa sin bloquear: sin confirmarExceso responde 409 con el exceso para que el admin decida.
    // Se evalúa con el proyecto final del modelo, porque la edición puede cambiarlo.
    async excesoDeNormativa(modelo:ModeloCasa):Promise<ExcesoNormativa | null>{
        const normativa = await this.normativaRepository.findOne({where:{proyecto:{id:modelo.proyecto.id}}, loadEagerRelations:false});
        return excesoDeNormativa(modelo, normativa?.coefConstructibilidad);
    }

    private async exigirConfirmacionNormativa(modelo:ModeloCasa, confirmado?:boolean){
        if(confirmado) return;
        const exceso = await this.excesoDeNormativa(modelo);
        if(exceso){
            throw new ConflictException({
                statusCode:409,
                error:'Conflict',
                message:`La superficie construida excede en ${exceso.exceso} m² el máximo de la normativa (${exceso.maximoConstruido} m²). Si es correcto, confirma para guardar.`,
                ...exceso,
            });
        }
    }

    private exigirTerrenoEnCasas(modelo:ModeloCasa){
        if(modelo.tipoVivienda === TipoVivienda.CASA && modelo.superficieTerreno == null){
            throw new BadRequestException('La superficie de terreno es obligatoria en una casa');
        }
    }

    // La copia queda como borrador y usa las mismas URLs de S3, así que no hay archivos que limpiar si falla.
    // Una sola transacción guarda el modelo con su galería (cascada) y crea las unidades: la misma cantidad que el original,
    // con los siguientes números libres del proyecto y sin piso (el admin las ajusta).
    async duplicarModeloCasa(id:string, nombreModelo:string):Promise<ModeloCasa>{
        const {id:_id, creadoEn:_creadoEn, fotos, unidades, ...datos} = await this.obtenerModeloAdmin(id);

        if(await this.buscarPorNombre(nombreModelo)){
            throw new ConflictException(`Ya existe un modelo con el nombre "${nombreModelo}". Elige otro nombre.`);
        }

        return this.modeloCasaRepository.manager.transaction(async (manager) => {
            const copia = await manager.save(ModeloCasa, Object.assign(new ModeloCasa(), datos, {
                nombreModelo, activo:false, estado:EstadoModelo.DISPONIBLE, unidades:0, unidadesReservadas:0, unidadesVendidas:0, unidadesArriendo:0,
                fotos:(fotos ?? []).map(({urlImagen, orden}) => Object.assign(new GaleriaModeloCasa(), {urlImagen, orden})),
            }));
            if(unidades > 0){
                copia.unidades = await this.unidadService.crearParaModelo(manager, copia, {cantidad:unidades});
            }
            return copia;
        });
    }

    // El formulario lo consulta antes de subir archivos a S3.
    async nombreDisponible(nombreModelo:string, excluirId?:string):Promise<{disponible:boolean}>{
        const existente = await this.buscarPorNombre(nombreModelo);
        return {disponible: !existente || existente.id === excluirId};
    }

    private async buscarProyectoDeViviendas(id:string):Promise<Proyecto>{
        const proyecto = await this.proyectoRepository.findOne({where:{id}});
        if(!proyecto){
            throw new NotFoundException('No se encuentra el proyecto');
        }
        if(proyecto.esStripCenter){
            throw new BadRequestException('Un strip center solo tiene locales: elige un proyecto de viviendas');
        }
        return proyecto;
    }

    // Sin distinguir mayúsculas, igual que el índice único UQ_modelo_casa_nombre_lower.
    private buscarPorNombre(nombreModelo:string):Promise<ModeloCasa | null>{
        return this.modeloCasaRepository.findOne({where:{nombreModelo:Raw((columna) => `LOWER(${columna}) = LOWER(:nombreModelo)`, {nombreModelo})}});
    }

    private async borrarModelo3dSinUso(url:string):Promise<void>{
    const key = this.s3Service.keyDeUrl(url, 'modelos3D');
    if(!key) return;
    try{
        if(await this.modeloCasaRepository.count({where:{modelo3dUrl:url}}) > 0) return;
        await this.s3Service.eliminarArchivo(key);
    }catch(error){
        this.logger.warn(`No se pudo borrar el modelo 3D anterior ${key}: ${(error as Error).message}`);
    }
}

    // Borrado definitivo, solo si nadie lo ha solicitado, porque las solicitudes y reservas son datos de clientes.
    // Si entra una solicitud justo antes del borrado, la llave foránea rechaza el DELETE.
    // Mejora pendiente: los archivos quedan en S3, porque una copia del modelo puede usar los mismos.
    async eliminarModeloCasa(id:string):Promise<{nombre:string}>{
        return this.modeloCasaRepository.manager.transaction(async (manager) => {
            const modelo = await manager.findOne(ModeloCasa, {where:{id}, select:{id:true, nombreModelo:true}, loadEagerRelations:false});
            if(!modelo){
                throw new NotFoundException('No se encontró el modelo');
            }
            const solicitudes = await manager.count(Solicitud, {where:{modeloCasa:{id}}});
            if(solicitudes > 0){
                throw new ConflictException(`«${modelo.nombreModelo}» tiene ${solicitudes} ${solicitudes === 1 ? 'solicitud' : 'solicitudes'} de clientes y no se puede eliminar. Despublícalo para sacarlo del catálogo.`);
            }
            await manager.delete(ModeloCasa, {id});
            return {nombre:modelo.nombreModelo};
        });
    }

    private async buscarCaracteristicas(ids:number[] = []):Promise<Caracteristica[]>{
        if(!ids.length) return [];
        const unicos = [... new Set(ids)];
        const caracteristicas = await this.caracteristicaRepository.findBy({id:In(unicos)});
        if(caracteristicas.length !== unicos.length){
            throw new BadRequestException('Algunas características elegidas ya no existen. Recarga la página.');
        }
        return caracteristicas;
    }

    async mostrarModelosCasa(filtros: FiltrosModeloCasaDto = {}):Promise<(ModeloCasa & {arriendos:ArriendoPublico[]})[]>{
        const ciudad = filtros.id_ciudad || filtros.id_region
            ? {...(filtros.id_ciudad && {id:filtros.id_ciudad}), ...(filtros.id_region && {region:{id:filtros.id_region}})}
            : undefined;

        // Lo que se pide igual en todas las ramas: el tipo, la moneda y el precio dependen de la rama.
        const base : FindOptionsWhere<ModeloCasa> = {
            activo:true,
            proyecto: {activo:true, ...(filtros.id_proyecto && {id:filtros.id_proyecto}), ...(ciudad && {ciudad})},
            ...(filtros.tipoVivienda && {tipoVivienda:filtros.tipoVivienda}),
            ...(filtros.mascotas !== undefined && {mascotas:filtros.mascotas}),
        };
        if(filtros.dormitorios !== undefined) base.dormitorios = MoreThanOrEqual(filtros.dormitorios);
        if(filtros.banos !== undefined) base.banos = MoreThanOrEqual(filtros.banos);
        if(filtros.superficieMin !== undefined) base.superficieConstruida = MoreThanOrEqual(filtros.superficieMin);

        const filtro : FindOptionsWhere<ModeloCasa> = {
            ...base,
            ...(filtros.tipoOperacion && {tipoOperacion:filtros.tipoOperacion}),
            ...(filtros.moneda && {moneda:filtros.moneda}),
        };
        // Los modelos se filtran por el precio con descuento; las rentas de arriendo, por su valor.
        const precio = rango(filtros.precioMin, filtros.precioMax);
        const precioConDescuento = rangoPrecioFinal(filtros.precioMin, filtros.precioMax);
        if(precioConDescuento) filtro.precio = precioConDescuento;

        // En "Arrendar" también entran los modelos de venta con una casa en arriendo disponible.
        const rentaMasBaja = filtros.tipoOperacion === TipoOperacion.ARRIENDO
            ? await this.rentasDeModelosEnVenta(base, precio, filtros.moneda)
            : new Map<string, number>();
        const where : FindOptionsWhere<ModeloCasa> | FindOptionsWhere<ModeloCasa>[] = rentaMasBaja.size > 0
            ? [filtro, {...base, tipoOperacion:TipoOperacion.VENTA, id:In([...rentaMasBaja.keys()])}]
            : filtro;

        const orden = filtros.orden ? ORDEN[filtros.orden] : {nombreModelo:'ASC' as const};
        const modelos = await this.modeloCasaRepository.find({where, order:{...orden, fotos:{orden:'ASC'}}});
        if(filtros.orden === 'precio_asc' || filtros.orden === 'precio_desc'){
            // Se ordena por el precio con descuento, y un modelo de venta que sale en Arrendar por su renta más baja.
            // La BD no puede ordenar así, y el sort de JS es estable.
            const precioEfectivo = (m:ModeloCasa) => rentaMasBaja.get(m.id) ?? precioFinal(m);
            const signo = filtros.orden === 'precio_asc' ? 1 : -1;
            modelos.sort((a, b) => signo * (precioEfectivo(a) - precioEfectivo(b)));
        }
        return this.conArriendos(modelos);
    }

    // Renta más baja de las casas DISPONIBLE (que caben en el rango) de cada modelo de venta que cumple los filtros.
    // Las rentas están en pesos: con moneda=UF no hay nada que comparar y no entra ninguno.
    private async rentasDeModelosEnVenta(base:FindOptionsWhere<ModeloCasa>, precio:FindOperator<number> | undefined, moneda?:Moneda):Promise<Map<string, number>>{
        const rentas = new Map<string, number>();
        if(moneda === Moneda.UF) return rentas;
        const casas = await this.modeloCasaRepository.manager.find(Unidad, {
            where:{arriendo:'DISPONIBLE', ...(precio && {renta:precio}), modeloCasa:{...base, tipoOperacion:TipoOperacion.VENTA}},
            select:{id:true, renta:true, modeloCasa:{id:true}}, relations:{modeloCasa:true}, loadEagerRelations:false,
        });
        for(const {renta, modeloCasa} of casas){
            rentas.set(modeloCasa.id, Math.min(renta!, rentas.get(modeloCasa.id) ?? Infinity));
        }
        return rentas;
    }

    // Lo único del arriendo que sale al público son las casas DISPONIBLE, con una sola consulta para todos los modelos.
    private async conArriendos(modelos:ModeloCasa[]):Promise<(ModeloCasa & {arriendos:ArriendoPublico[]})[]>{
        const arriendos = await this.unidadService.arriendosDisponibles(modelos.map((m) => m.id));
        return modelos.map((m) => ({...m, arriendos:arriendos.get(m.id) ?? []}));
    }

    async obtenerModeloByID(id:string): Promise<ModeloCasa & {arriendos:ArriendoPublico[]}>{
        const modelo = await this.modeloCasaRepository.findOne({where:{id:id,activo:true,proyecto:{activo:true}},order:{fotos:{orden:'ASC'}}});

        if(!modelo){
            throw new NotFoundException('No se encontró el modelo');
        }

        return (await this.conArriendos([modelo]))[0];
    }

    listarModelosAdmin():Promise<ModeloCasa[]>{
        return this.modeloCasaRepository.find({where:{proyecto:{deParticular:false}}, order:{nombreModelo:'ASC', fotos:{orden:'ASC'}}});
    }

    async obtenerModeloAdmin(id:string):Promise<ModeloCasa>{
        const modelo = await this.modeloCasaRepository.findOne({where:{id}, order:{fotos:{orden:'ASC'}}});
        if(!modelo){
            throw new NotFoundException('No se encontró el modelo');
        }
        return modelo;
    }

    async agregarFoto(id:string, agregarFotoDto: AgregarFotoDto){
        this.s3Service.exigirArchivo(agregarFotoDto.urlImagen, 'modelosImagenes');
        const modelo = await this.modeloCasaRepository.findOne({where:{id}});
        if(!modelo){
            throw new NotFoundException('No se encontró el modelo');
        }

        const existeFoto = await this.galeriaRepository.findOne({where:{urlImagen:agregarFotoDto.urlImagen, modeloCasa:{id}}});

        if(existeFoto){
            throw new ConflictException('Esta foto ya está en la galería del modelo')
        }

        const foto = new GaleriaModeloCasa();
            foto.modeloCasa = modelo;
            foto.urlImagen = agregarFotoDto.urlImagen;
            foto.orden = agregarFotoDto.orden ?? await this.galeriaRepository.count({where:{modeloCasa:{id}}});

        const guardarFoto = await this.galeriaRepository.save(foto);
        return {id:guardarFoto.id, urlImagen:guardarFoto.urlImagen, orden:guardarFoto.orden};
    }

    async eliminarFoto(id:string, foto_id:string):Promise<void>{
        const foto = await this.galeriaRepository.findOne({where:{id:foto_id, modeloCasa:{id}}});

        if(!foto){
            throw new NotFoundException('Foto no encontrada');
        }

        await this.galeriaRepository.remove(foto);
    }

    // Exige la lista completa, porque un orden parcial dejaría posiciones repetidas.
    async ordenarFotos(id:string, ids:string[]){
        const fotos = await this.galeriaRepository.find({where:{modeloCasa:{id}}});
        const porId = new Map(fotos.map((f) => [f.id, f]));
        if(ids.length !== fotos.length || ids.some((fotoId) => !porId.has(fotoId))){
            throw new BadRequestException('La lista debe contener exactamente las fotos del modelo');
        }

        const ordenadas = ids.map((fotoId, orden) => Object.assign(porId.get(fotoId)!, {orden}));
        await this.galeriaRepository.save(ordenadas);
        return ordenadas.map(({id:fotoId, urlImagen, orden}) => ({id:fotoId, urlImagen, orden}));
    }
}