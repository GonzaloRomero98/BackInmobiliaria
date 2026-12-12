import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { ConfigService } from "@nestjs/config";
import { Cron, CronExpression } from "@nestjs/schedule";
import { Solicitud } from "./entities/solicitud.entity";
import { Between, FindOptionsWhere, In, IsNull, LessThan, Not, Raw, Repository } from "typeorm";
import { ModeloCasa } from "../modeloCasa/entities/modeloCasa.entity";
import { CrearSolicitudDto } from "./dto/crearSolicitud.dto";
import { ListarSolicitudesDto } from "./dto/listarSolicitudes.dto";
import { AuditoriaService } from "../auditoria/auditoria.service";
import { Reserva } from "../reserva/entities/reserva.entity";
import { ESTADOS_CONSERVADOS, EstadoReserva } from "../reserva/reserva.enum";
import { CorregirDatosSolicitudDto } from "./dto/corregirDatosSolicitud.dto";
import { escaparLike } from "../auditoria/auditoria.service";
import { NotaSolicitud } from "./entities/notaSolicitud.entity";
import { Cotizacion, DatosCotizacion } from "./entities/cotizacion.entity";
import { CrearSolicitudPanelDto } from "./dto/crearSolicitudPanel.dto";
import { ActualizarVisitaDto } from "./dto/actualizarVisita.dto";
import { CrearCotizacionDto } from "./dto/crearCotizacion.dto";
import { ETIQUETA_ETAPA, ETIQUETA_MOTIVO_DESCARTE, ETIQUETA_ORIGEN, ETIQUETA_VISITA, EstadoVisita, MotivoDescarte, OrigenSolicitud } from "./solicitud.enum";
import { CorreoService, nombreParaSaludo } from "../correo/correo.service";
import { dentroDeHorario } from "../proyecto/horarioSala";
import { TipoOperacion } from "../modeloCasa/modelo-casa.enum";
import { calcularEtapa, SIN_CONTACTAR, tieneReservaActiva } from "./etapa";
import { DescartarSolicitudDto } from "./dto/descartarSolicitud.dto";
import { Local } from "../proyecto/entities/local.entity";
import { EstadoLocal } from "../proyecto/proyecto.enum";
import { Unidad } from "../unidad/entities/unidad.entity";

const fechaHoraChile = (fecha: Date) => fecha.toLocaleString('es-CL', {
    timeZone:'America/Santiago', day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
// "AAAA-MM-DD" del día en Chile, no en UTC (el servidor corre en UTC).
const diaChile = (fecha: Date) => fecha.toLocaleDateString('en-CA', {timeZone:'America/Santiago'});
const PROXIMO_CONTACTO_DIAS_MAXIMOS = 180;
// Para el cliente se usa una fecha más legible, por ejemplo "martes, 24 de noviembre, 11:00".
// "lunes 14 de diciembre a las 10:00", en hora de Chile.
const fechaParaCliente = (fecha: Date) => {
    const dia = fecha.toLocaleDateString('es-CL', {timeZone:'America/Santiago', weekday:'long', day:'numeric', month:'long'}).replace(',', '');
    const hora = fecha.toLocaleTimeString('es-CL', {timeZone:'America/Santiago', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
    return `${dia} a las ${hora}`;
};

const RETENCION_DIAS_POR_DEFECTO = 365;
// Un valor menor (o vacío, que Number() convierte en 0) borraría casi todas las solicitudes.
export const RETENCION_DIAS_MINIMOS = 30;
// Ley 19.628: los datos necesarios para cumplir un contrato se conservan.
const MSJ_RESERVA_ACTIVA = 'La solicitud tiene una reserva activa o una venta; sus datos se conservan para ejecutar el contrato. Si la reserva se anula, se podrá eliminar.';
const VISITA_DIAS_MAXIMOS = 60;
const MSJ_VISITA_LOCAL = 'Las visitas a locales se coordinan por teléfono';
const MSJ_COTIZAR_ARRIENDO = 'Las casas en arriendo no se cotizan';
const CAMPOS_CONTACTO = ['nombre', 'apellido', 'correo', 'celular'] as const;
const LISTA = new Intl.ListFormat('es', {type:'conjunction'});

// Excel ejecuta como fórmula un texto que empieza con =, @, + o -, así que se le antepone una comilla.
export function celdaCsv(valor:string):string{
    const seguro = /^[=@\t\r]|^[+-](?![\d\s]+$)/.test(valor) ? `'${valor}` : valor;
    return /[";\r\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

@Injectable()
export class SolicitudService{
    private readonly logger = new Logger('Solicitudes');

    constructor(
        @InjectRepository(Solicitud)
        private readonly solicitudRepository : Repository<Solicitud>,
        @InjectRepository(ModeloCasa)
        private readonly modeloCasaRepostory : Repository<ModeloCasa>,
        private readonly configService: ConfigService,
        private readonly auditoriaService: AuditoriaService,
        @InjectRepository(Reserva)
        private readonly reservaRepository : Repository<Reserva>,
        @InjectRepository(NotaSolicitud)
        private readonly notaRepository : Repository<NotaSolicitud>,
        @InjectRepository(Cotizacion)
        private readonly cotizacionRepository : Repository<Cotizacion>,
        private readonly correoService: CorreoService,
        @InjectRepository(Local)
        private readonly localRepository : Repository<Local>,
    ){}

    crearSolicitud(crearSolicitudDto:CrearSolicitudDto):Promise<Solicitud>{
        return this.guardarNueva(crearSolicitudDto, OrigenSolicitud.WEB);
    }

    // Desde el panel la secretaria ya habla con el cliente, por eso queda contactado y la visita confirmada.
    crearDesdePanel(dto:CrearSolicitudPanelDto):Promise<Solicitud>{
        return this.guardarNueva(dto, dto.origen);
    }

    private async guardarNueva(crearSolicitudDto:Omit<CrearSolicitudDto, 'aceptaPrivacidad'>, origen:OrigenSolicitud):Promise<Solicitud>{
        const desdePanel = origen !== OrigenSolicitud.WEB;
        const {id_modelo_casa, id_local} = crearSolicitudDto;
        if((id_modelo_casa == null) === (id_local == null)){
            throw new BadRequestException('Indica un modelo o un local, solo uno de los dos');
        }
        const local = id_local ? await this.localConsultable(id_local, !!crearSolicitudDto.visitaPreferida) : null;
        const modeloCasa = id_modelo_casa
            ? await this.modeloCasaRepostory.findOne({where:{id:id_modelo_casa, activo:true, proyecto:{activo:true}}})
            : null;

        if(id_modelo_casa && !modeloCasa){
            throw new NotFoundException('El modelo elegido no existe o ya no está publicado.');
        }
        const unidad = modeloCasa && crearSolicitudDto.id_unidad ? await this.unidadConsultable(crearSolicitudDto.id_unidad, modeloCasa) : null;
        const visitaPreferida = modeloCasa ? this.validarVisita(crearSolicitudDto.visitaPreferida, modeloCasa, desdePanel) : null;

        const solicitud = new Solicitud();
            solicitud.nombre = crearSolicitudDto.nombre;
            solicitud.apellido = crearSolicitudDto.apellido;
            solicitud.correo = crearSolicitudDto.correo;
            solicitud.celular = crearSolicitudDto.celular;
            solicitud.mensaje = crearSolicitudDto.mensaje ?? null;
            solicitud.consentimientoEn = new Date();
            solicitud.modeloCasa = modeloCasa;
            solicitud.local = local;
            solicitud.unidad = unidad;
            solicitud.visitaPreferida = visitaPreferida;
            solicitud.visitaEstado = visitaPreferida ? (desdePanel ? EstadoVisita.CONFIRMADA : EstadoVisita.POR_CONFIRMAR) : null;
            solicitud.origen = origen;
            solicitud.contactado = desdePanel;

        const guardada = await this.solicitudRepository.save(solicitud);
        if(visitaPreferida) this.avisarVisita(guardada, desdePanel);
        return guardada;
    }

    // Una casa del modelo que sigue en arriendo. Sin bloqueo: si la marcan arrendada justo después, el ejecutivo lo ve en la ficha.
    private async unidadConsultable(id:string, modeloCasa:ModeloCasa):Promise<Unidad>{
        const unidad = await this.solicitudRepository.manager.findOne(Unidad, {where:{id}, relations:{modeloCasa:true}, loadEagerRelations:false});
        if(!unidad){
            throw new NotFoundException('La casa no existe');
        }
        if(unidad.modeloCasa.id !== modeloCasa.id){
            throw new BadRequestException('Esa casa no es de este modelo');
        }
        if(unidad.arriendo !== 'DISPONIBLE'){
            throw new ConflictException('Esa casa ya fue arrendada');
        }
        return unidad;
    }

    // Solo un local disponible de un strip center publicado, y sin visita.
    private async localConsultable(id:string, conVisita:boolean):Promise<Local>{
        if(conVisita){
            throw new BadRequestException(MSJ_VISITA_LOCAL);
        }
        const local = await this.localRepository.findOne({where:{id, proyecto:{activo:true, esStripCenter:true}}, relations:{proyecto:true}});
        if(!local){
            throw new NotFoundException('El local no existe o no está publicado');
        }
        if(local.estado === EstadoLocal.ARRENDADO){
            throw new ConflictException('Ese local ya está arrendado');
        }
        return local;
    }

    // Se envía sin esperar la respuesta de Gmail para no demorar la petición.
    private avisarVisita(solicitud:Solicitud, confirmada:boolean, recordatorio = false):void{
        // Un local nunca tiene visita (localConsultable y actualizarVisita la rechazan).
        const modelo = solicitud.modeloCasa!;
        const proyecto = modelo.proyecto;
        const fecha = fechaParaCliente(solicitud.visitaPreferida!);
        const destino = proyecto.salaLatitud !== null && proyecto.salaLongitud !== null
            ? `${proyecto.salaLatitud},${proyecto.salaLongitud}` : proyecto.salaDireccion ?? '';
        const nombre = solicitud.origen === OrigenSolicitud.WEB ? nombreParaSaludo(solicitud.nombre) : solicitud.nombre;
        const lineas = [
            nombre ? `Hola ${nombre}:` : 'Hola:',
            '',
            recordatorio
                ? `Te recordamos tu visita de mañana, ${fecha}, a la sala de ventas de ${proyecto.nombre} (modelo ${modelo.nombreModelo}).`
                : confirmada
                ? `Tu visita a la sala de ventas de ${proyecto.nombre} (modelo ${modelo.nombreModelo}) está confirmada para el ${fecha}.`
                : `Recibimos tu solicitud de visita a la sala de ventas de ${proyecto.nombre} (modelo ${modelo.nombreModelo}) para el ${fecha}. Te contactaremos dentro de 48 horas hábiles para confirmarla.`,
            '',
            `Dirección: ${proyecto.salaDireccion}`,
            proyecto.salaHorario ? `Horario: ${proyecto.salaHorario}` : null,
            proyecto.salaTelefono ? `Teléfono: ${proyecto.salaTelefono}` : null,
            `Cómo llegar: https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}`,
            '',
            // Sin teléfono de la sala no se ofrece otra vía: nadie asegura que se lean las respuestas a este correo.
            ...(proyecto.salaTelefono ? [`Si no puedes asistir o quieres cambiar la hora, llámanos al ${proyecto.salaTelefono}.`, ''] : []),
            'Saludos,',
            'Equipo de ventas Inmocap',
        ];
        const texto = lineas.filter((linea) => linea !== null).join('\n');
        // Sin confirmar, el correo lo dispara el formulario público y cuenta para el tope diario.
        void (recordatorio
            ? this.correoService.enviar(solicitud.correo, `Recordatorio de visita: ${proyecto.nombre}`, texto)
            : confirmada
            ? this.correoService.enviar(solicitud.correo, `Visita confirmada: ${proyecto.nombre}`, texto)
            : this.correoService.enviarDesdeWeb(solicitud.correo, `Recibimos tu solicitud de visita: ${proyecto.nombre}`, texto));
    }

    // Solo si el proyecto tiene sala de ventas, y entre ahora y VISITA_DIAS_MAXIMOS días.
    // Desde el panel no se exige el horario: la secretaria puede acordar con el cliente una hora especial.
    private validarVisita(visita:string | undefined, modeloCasa:ModeloCasa, desdePanel:boolean):Date | null{
        if(!visita) return null;
        if(!modeloCasa.proyecto?.salaDireccion){
            throw new BadRequestException('El proyecto no tiene sala de ventas para agendar una visita');
        }
        const fecha = new Date(visita);
        const ahora = Date.now();
        if(fecha.getTime() <= ahora || fecha.getTime() > ahora + VISITA_DIAS_MAXIMOS * 24 * 60 * 60 * 1000){
            throw new BadRequestException(`La visita debe ser una fecha futura dentro de los próximos ${VISITA_DIAS_MAXIMOS} días`);
        }
        const horarios = modeloCasa.proyecto.salaHorarios;
        if(!desdePanel && horarios && !dentroDeHorario(fecha, horarios)){
            throw new BadRequestException(`La sala de ventas no atiende a esa hora${modeloCasa.proyecto.salaHorario ? `. Horario: ${modeloCasa.proyecto.salaHorario}` : ''}`);
        }
        return fecha;
    }

    async resumen():Promise<{pendientes:number}>{
        return {pendientes: await this.solicitudRepository.count({where:SIN_CONTACTAR})};
    }

    // Ids de las solicitudes con al menos una cotización, en una sola consulta (sin ids: todas, para el CSV).
    private async conCotizacion(ids?:string[]):Promise<Set<string>>{
        if(ids?.length === 0) return new Set();
        const cotizaciones = await this.cotizacionRepository.find({
            select:{id:true, solicitud:{id:true}}, relations:{solicitud:true}, loadEagerRelations:false,
            where:ids ? {solicitud:{id:In(ids)}} : {},
        });
        return new Set(cotizaciones.map((c) => c.solicitud.id));
    }

    mostrarSolicitudes(): Promise<Solicitud[]>{
        return this.solicitudRepository.find({relations:{modeloCasa:true, local:{proyecto:true}, unidad:true, reservas:{unidad:true}},order:{creadoEn:'DESC'}})
    }

    async listarSolicitudes({pagina, limite, filtro, buscar}:ListarSolicitudesDto){
        const terminos = buscar ? buscar.split(/\s+/).filter(Boolean).slice(0, 5) : [];
        const coincide = terminos.length === 0 ? {} : {
            id: Raw((columna) => `${columna} IN (SELECT s.id FROM solicitud s WHERE ${
                terminos.map((_, i) => `concat_ws(' ', s.nombre, s.apellido, s.correo, s.celular) ILIKE :termino${i}`).join(' AND ')})`,
                Object.fromEntries(terminos.map((t, i) => [`termino${i}`, `%${escaparLike(t)}%`]))),
        };
        // Las descartadas solo se ven en "Todas" y en "Descartados".
        const where = {
            ...{
                pendientes:SIN_CONTACTAR,
                contactados:{contactado:true, descartadoEn:IsNull()},
                visita:{visitaPreferida:Not(IsNull()), descartadoEn:IsNull()},
                descartados:{descartadoEn:Not(IsNull())},
                todas:{},
            }[filtro],
            ...coincide,
        };
        const [[solicitudes, total], pendientes] = await Promise.all([
            this.solicitudRepository.findAndCount({
                where, relations:{modeloCasa:true, local:{proyecto:true}, unidad:true, reservas:{unidad:true}},
                // id desempata las solicitudes del mismo instante; sin él una fila podría repetirse entre páginas.
                order:{creadoEn:'DESC', id:'ASC'},
                skip:(pagina - 1) * limite, take:limite,
            }),
            this.solicitudRepository.count({where:SIN_CONTACTAR}),
        ]);
        const cotizadas = await this.conCotizacion(solicitudes.map((s) => s.id));
        return {
            solicitudes:solicitudes.map((s) => ({...s, etapa:calcularEtapa(s, cotizadas.has(s.id))})),
            total, pendientes, pagina, limite,
        };
    }

    async obtenerSolicitud(id:string){
        // Las relaciones eager no se cargan dentro de una relación pedida a mano, por eso se pide la ciudad.
        const solicitud = await this.solicitudRepository.findOne({where:{id}, relations:{modeloCasa:{proyecto:{ciudad:{region:true}}}, local:{proyecto:{ciudad:{region:true}}}, unidad:true, reservas:{unidad:true}}});
        if(!solicitud){
            throw new NotFoundException('Solicitud no encontrada');
        }
        const autor = {relations:{usuario:true}, loadEagerRelations:false} as const;
        const [notas, cotizaciones] = await Promise.all([
            this.notaRepository.find({
                where:{solicitud:{id}}, loadEagerRelations:false, relations:{usuario:true, solicitudRelacionada:true}, order:{creadoEn:'DESC'},
                select:{id:true, texto:true, creadoEn:true, usuario:{id:true, nombre:true}, solicitudRelacionada:{id:true}},
            }),
            this.cotizacionRepository.find({
                where:{solicitud:{id}}, ...autor, order:{folio:'DESC'},
                select:{id:true, folio:true, datos:true, creadoEn:true, usuario:{id:true, nombre:true}},
            }),
        ]);
        return {...solicitud, etapa:calcularEtapa(solicitud, cotizaciones.length > 0), notas, cotizaciones};
    }

    private async buscar(id:string, relations?:{reservas:true}):Promise<Solicitud>{
        const solicitud = await this.solicitudRepository.findOne({where:{id}, relations});
        if(!solicitud){
            throw new NotFoundException('Solicitud no encontrada');
        }
        return solicitud;
    }

    // No cambia "contactado". Una reserva activa se anula antes, para que el descarte no quede encima de un contrato.
    // shortcut: no bloquea la fila; una reserva creada en el mismo instante por otra persona podría quedar en una descartada. Si pasa, bloquear la solicitud en ambos lados.
    async descartar(id:string, {motivo, detalle}:DescartarSolicitudDto):Promise<Solicitud>{
        const solicitud = await this.buscar(id, {reservas:true});
        if(solicitud.descartadoEn){
            throw new ConflictException('La solicitud ya está descartada');
        }
        if(tieneReservaActiva(solicitud.reservas)){
            throw new ConflictException('Anula la reserva antes de descartar');
        }
        solicitud.descartadoEn = new Date();
        solicitud.motivoDescarte = motivo;
        solicitud.motivoDescarteDetalle = motivo === MotivoDescarte.OTRO ? detalle! : null;
        solicitud.proximoContacto = null;
        return this.solicitudRepository.save(solicitud);
    }

    async reactivar(id:string):Promise<Solicitud>{
        const solicitud = await this.buscar(id);
        solicitud.descartadoEn = null;
        solicitud.motivoDescarte = null;
        solicitud.motivoDescarteDetalle = null;
        return this.solicitudRepository.save(solicitud);
    }

    // La fecha llega como "AAAA-MM-DD" y se compara con el día de hoy en Chile.
    async agendarContacto(id:string, fecha:string | null):Promise<Solicitud>{
        const solicitud = await this.buscar(id);
        if(solicitud.descartadoEn){
            throw new ConflictException('Reactiva la solicitud antes de agendar el próximo contacto');
        }
        if(fecha !== null){
            const hoy = diaChile(new Date());
            const [anio, mes, dia] = hoy.split('-').map(Number);
            const maximo = new Date(Date.UTC(anio, mes - 1, dia + PROXIMO_CONTACTO_DIAS_MAXIMOS)).toISOString().slice(0, 10);
            if(fecha < hoy || fecha > maximo){
                throw new BadRequestException(`El próximo contacto debe ser entre hoy y los próximos ${PROXIMO_CONTACTO_DIAS_MAXIMOS} días`);
            }
        }
        solicitud.proximoContacto = fecha;
        return this.solicitudRepository.save(solicitud);
    }

    async agregarNota(id:string, texto:string, idUsuario:string):Promise<NotaSolicitud>{
        if(!await this.solicitudRepository.exists({where:{id}})){
            throw new NotFoundException('Solicitud no encontrada');
        }
        return this.notaRepository.save(this.notaRepository.create({texto, solicitud:{id}, usuario:{id:idUsuario}}));
    }

    async actualizarVisita(id:string, {fecha, estado}:ActualizarVisitaDto, idUsuario:string):Promise<Solicitud>{
        if(!fecha && !estado){
            throw new BadRequestException('Indica una fecha o un estado para la visita');
        }
        const solicitud = await this.solicitudRepository.findOne({where:{id}, relations:{modeloCasa:{proyecto:true}}});
        if(!solicitud){
            throw new NotFoundException('Solicitud no encontrada');
        }
        if(!solicitud.modeloCasa){
            throw new BadRequestException(MSJ_VISITA_LOCAL);
        }
        let nota: string | null = null;
        const estadoAnterior = solicitud.visitaEstado;
        if(fecha){
            const nueva = this.validarVisita(fecha, solicitud.modeloCasa, true)!;
            const anterior = solicitud.visitaPreferida;
            nota = anterior
                ? `Visita reagendada: del ${fechaHoraChile(anterior)} al ${fechaHoraChile(nueva)}.`
                : `Visita agendada para el ${fechaHoraChile(nueva)}.`;
            solicitud.visitaPreferida = nueva;
            solicitud.visitaEstado = estado ?? EstadoVisita.CONFIRMADA;
        }else{
            if(!solicitud.visitaPreferida){
                throw new BadRequestException('La solicitud no tiene una visita agendada');
            }
            solicitud.visitaEstado = estado!;
        }
        const asistencia = solicitud.visitaEstado === EstadoVisita.ASISTIO || solicitud.visitaEstado === EstadoVisita.NO_ASISTIO;
        if(asistencia && solicitud.visitaPreferida!.getTime() > Date.now()){
            throw new BadRequestException('La asistencia se marca después de la hora de la visita');
        }
        if(solicitud.visitaEstado !== EstadoVisita.POR_CONFIRMAR){
            solicitud.contactado = true;
        }
        const guardada = await this.solicitudRepository.manager.transaction(async (manager) => {
            const guardada = await manager.save(solicitud);
            if(nota){
                await manager.save(manager.create(NotaSolicitud, {texto:nota, solicitud:{id}, usuario:{id:idUsuario}}));
            }
            return guardada;
        });
        // Se avisa al confirmar o al cambiar la fecha de una visita confirmada, no al marcar la asistencia.
        if(guardada.visitaEstado === EstadoVisita.CONFIRMADA && (fecha || estadoAnterior !== EstadoVisita.CONFIRMADA)){
            this.avisarVisita(guardada, true);
        }
        return guardada;
    }

    // Guarda el precio y el modelo leídos aquí junto con las condiciones elegidas. El folio lo asigna la BD.
    async emitirCotizacion(id:string, dto:CrearCotizacionDto, idUsuario:string):Promise<Cotizacion>{
        const solicitud = await this.solicitudRepository.findOne({where:{id}, relations:{modeloCasa:true, unidad:true}});
        if(!solicitud){
            throw new NotFoundException('Solicitud no encontrada');
        }
        const modelo = solicitud.modeloCasa;
        if(!modelo){
            throw new BadRequestException('Los locales no se cotizan');
        }
        if(solicitud.unidad){
            throw new BadRequestException(MSJ_COTIZAR_ARRIENDO);
        }
        // El crédito (pie, tasa, plazo) solo aplica a la venta; en arriendo se guarda null aunque vengan.
        const esVenta = modelo.tipoOperacion === TipoOperacion.VENTA;
        if(esVenta && (dto.pie == null || dto.tasa == null || dto.plazo == null)){
            throw new BadRequestException('El pie, la tasa y el plazo son obligatorios en la cotización de una venta');
        }
        const datos: DatosCotizacion = {
            nombreModelo:modelo.nombreModelo, precio:Number(modelo.precio), moneda:modelo.moneda, tipoOperacion:modelo.tipoOperacion,
            uf:dto.uf ? {valor:dto.uf.valor, fecha:dto.uf.fecha} : null,
            pie:esVenta ? dto.pie! : null, tasa:esVenta ? dto.tasa! : null, plazo:esVenta ? dto.plazo! : null,
            validez:dto.validez, nota:dto.nota?.trim() ?? '',
            bono:modelo.bono, descuentoPct:modelo.descuentoPct, pieCuotas:modelo.pieCuotas, prestamoPiePct:modelo.prestamoPiePct,
        };
        return this.cotizacionRepository.save(this.cotizacionRepository.create({datos, solicitud:{id}, usuario:{id:idUsuario}}));
    }

    // CSV con ";" y BOM para que Excel en español lo abra con columnas y tildes correctas. La exportación queda auditada.
    async exportarCsv(usuario:{id:string, correo:string, rol:string}):Promise<string>{
        const [solicitudes, cotizadas] = await Promise.all([this.mostrarSolicitudes(), this.conCotizacion()]);
        const filas = [
            ['Fecha', 'Nombre', 'Apellido', 'Correo', 'Celular', 'Proyecto', 'Modelo', 'Mensaje', 'Etapa', 'Motivo de descarte', 'Próximo contacto', 'Visita preferida', 'Estado visita', 'Origen'],
            ...solicitudes.map((s) => [
                s.creadoEn.toISOString(), s.nombre, s.apellido, s.correo, s.celular,
                s.modeloCasa?.proyecto?.nombre ?? s.local?.proyecto?.nombre ?? '',
                s.modeloCasa?.nombreModelo ?? (s.local ? `Local ${s.local.numero}` : ''), s.mensaje ?? '',
                ETIQUETA_ETAPA[calcularEtapa(s, cotizadas.has(s.id))],
                s.motivoDescarte ? [ETIQUETA_MOTIVO_DESCARTE[s.motivoDescarte], s.motivoDescarteDetalle].filter(Boolean).join(': ') : '',
                s.proximoContacto ?? '',
                s.visitaPreferida?.toISOString() ?? '',
                s.visitaEstado ? ETIQUETA_VISITA[s.visitaEstado] : '',
                ETIQUETA_ORIGEN[s.origen] ?? '',
            ]),
        ];

        await this.auditoriaService.registrar({
            accion:'EXPORTAR_SOLICITUDES', exito:true,
            idUsuario:usuario.id, correo:usuario.correo, rol:usuario.rol,
            detalle:{cantidad:solicitudes.length},
        });
        return '﻿' + filas.map((fila) => fila.map(celdaCsv).join(';')).join('\r\n');
    }

    async marcarContactado(id:string):Promise<Solicitud>{
        const solicitud = await this.solicitudRepository.findOne({where:{id}});
        if(!solicitud){
            throw new NotFoundException('Solicitud no encontrada');
        }

        solicitud.contactado= true;
        return this.solicitudRepository.save(solicitud);
    }

    // Derecho de rectificación (Ley 21.719). La nota dice qué campos cambiaron, pero no el valor anterior,
    // para que el dato erróneo no quede copiado en el seguimiento.
    async corregirDatos(id:string, dto:CorregirDatosSolicitudDto, idUsuario:string):Promise<Solicitud>{
        const solicitud = await this.solicitudRepository.findOne({where:{id}});
        if(!solicitud){
            throw new NotFoundException('Solicitud no encontrada');
        }
        const corregidos = CAMPOS_CONTACTO.filter((campo) => dto[campo] != null && dto[campo] !== solicitud[campo]);
        if(corregidos.length === 0) return solicitud;
        for(const campo of corregidos) solicitud[campo] = dto[campo]!;

        return this.solicitudRepository.manager.transaction(async (manager) => {
            const guardada = await manager.save(solicitud);
            await manager.save(manager.create(NotaSolicitud, {
                texto:`Se corrigieron los datos de contacto: ${LISTA.format(corregidos)}.`, solicitud:{id}, usuario:{id:idUsuario},
            }));
            return guardada;
        });
    }

    async eliminarSolicitud(id:string):Promise<void>{
        if(await this.borrarSolicitudes({id}) === 0){
            throw new NotFoundException('Solicitud no encontrada');
        }
    }

    // Si una de sus solicitudes tiene una reserva activa, no se borra ninguna.
    async eliminarPorCorreo(correo:string):Promise<{eliminadas:number}>{
        return {eliminadas: await this.borrarSolicitudes({correo:Raw((columna) => `LOWER(${columna}) = LOWER(:correo)`, {correo})})};
    }

    // Borra las solicitudes junto con sus reservas anuladas, en una transacción.
    // La BD no deja borrar una solicitud que tenga otra reserva (FK sin cascada), así que si hay una reserva activa o una venta,
    // incluso una creada justo ahora por otra persona, falla todo y se responde 409 sin perder la reserva.
    private async borrarSolicitudes(where:FindOptionsWhere<Solicitud>):Promise<number>{
        try{
            return await this.solicitudRepository.manager.transaction(async (manager) => {
                const ids = (await manager.find(Solicitud, {where, select:{id:true}, loadEagerRelations:false})).map((s) => s.id);
                if(ids.length === 0) return 0;
                await manager.createQueryBuilder().delete().from(Reserva)
                    .where('id_solicitud IN (:...ids) AND estado = :anulada', {ids, anulada:EstadoReserva.ANULADA})
                    .execute();
                return (await manager.delete(Solicitud, {id:In(ids)})).affected ?? 0;
            });
        }catch(error){
            if((error as {constraint?:string}).constraint === 'FK_reserva_solicitud'){
                throw new ConflictException(MSJ_RESERVA_ACTIVA);
            }
            throw error;
        }
    }

    // Recordatorio del día anterior. A las 9:00 el día de Chile de mañana es el mismo aunque cambie la hora,
    // así que se traen las visitas de las próximas 36 h y se filtran por fecha.
    // Mejora pendiente: si la API está caída a las 9:00 ese día no se envía; para reintentar habría que guardar "recordatorio enviado".
    @Cron('0 9 * * *', {timeZone:'America/Santiago'})
    async enviarRecordatorios():Promise<number>{
        const ahora = Date.now();
        const manana = diaChile(new Date(ahora + 24 * 60 * 60 * 1000));
        const candidatas = await this.solicitudRepository.find({
            where:{visitaEstado:EstadoVisita.CONFIRMADA, visitaPreferida:Between(new Date(ahora), new Date(ahora + 36 * 60 * 60 * 1000))},
            relations:{modeloCasa:{proyecto:true}},
        });
        const visitas = candidatas.filter((s) => diaChile(s.visitaPreferida!) === manana);
        visitas.forEach((s) => this.avisarVisita(s, true, true));
        return visitas.length;
    }

    // Retención: los datos personales de las solicitudes se borran al cumplir el plazo.
    @Cron(CronExpression.EVERY_DAY_AT_3AM, {timeZone:'America/Santiago'})
    async eliminarVencidas():Promise<number>{
        const valor = this.configService.get<string>('SOLICITUD_RETENCION_DIAS');
        const dias = valor === undefined ? RETENCION_DIAS_POR_DEFECTO : Number(valor);
        if(!Number.isInteger(dias) || dias < RETENCION_DIAS_MINIMOS){
            this.logger.error(`SOLICITUD_RETENCION_DIAS="${valor}" no es válido (entero de ${RETENCION_DIAS_MINIMOS} o más). No se borró ninguna solicitud.`);
            return 0;
        }
        const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
        // Las solicitudes con reserva activa o venta se conservan mientras dure el contrato, y las de una venta devuelta como su historial.
        const protegidas = await this.reservaRepository.find({
            where:{estado:In(ESTADOS_CONSERVADOS)}, relations:{solicitud:true}, select:{id:true, solicitud:{id:true}},
        });
        // Si alguien reserva una de estas solicitudes justo ahora, falla todo y se reintenta mañana.
        const ids = protegidas.map((r) => r.solicitud.id);
        const eliminadas = await this.borrarSolicitudes({creadoEn: LessThan(limite), ...(ids.length ? {id:Not(In(ids))} : {})});

        await this.auditoriaService.registrar({
            accion:'RETENCION_SOLICITUDES',
            exito:true,
            detalle:{dias, eliminadas},
        });
        return eliminadas;
    }
}
