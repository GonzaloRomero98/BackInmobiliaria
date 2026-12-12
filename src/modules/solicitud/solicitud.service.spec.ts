import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FindOperator, In, IsNull, Not, Repository } from 'typeorm';
import { celdaCsv, SolicitudService } from './solicitud.service';
import { Solicitud } from './entities/solicitud.entity';
import { ModeloCasa } from '../modeloCasa/entities/modeloCasa.entity';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { Reserva } from '../reserva/entities/reserva.entity';
import { EstadoReserva } from '../reserva/reserva.enum';
import { NotaSolicitud } from './entities/notaSolicitud.entity';
import { Cotizacion } from './entities/cotizacion.entity';
import { CorreoService, nombreParaSaludo } from '../correo/correo.service';
import { Local } from '../proyecto/entities/local.entity';

describe('SolicitudService', () => {
  let solicitudRepo: { exists: jest.Mock; findOne: jest.Mock; find: jest.Mock; findAndCount: jest.Mock; count: jest.Mock; save: jest.Mock; delete: jest.Mock };
  let modeloRepo: { findOne: jest.Mock };
  let localRepo: { findOne: jest.Mock };
  let reservaRepo: { exists: jest.Mock; find: jest.Mock };
  let auditoria: { registrar: jest.Mock };
  let notaRepo: { find: jest.Mock; save: jest.Mock; create: jest.Mock };
  let cotizacionRepo: { find: jest.Mock; save: jest.Mock; create: jest.Mock };
  let manager: { save: jest.Mock; create: jest.Mock; find: jest.Mock; delete: jest.Mock; createQueryBuilder: jest.Mock };
  let qbReserva: Record<'delete' | 'from' | 'where' | 'execute', jest.Mock>;
  let correo: { enviar: jest.Mock; enviarDesdeWeb: jest.Mock };
  let service: SolicitudService;
  const dto = {
    nombre: 'Juan', apellido: 'Pérez', correo: 'j@p.cl', celular: '+56911111111',
    id_modelo_casa: '11111111-1111-4111-8111-111111111111', aceptaPrivacidad: true,
  };

  function crear(config: Record<string, string> = {}) {
    service = new SolicitudService(
      solicitudRepo as unknown as Repository<Solicitud>,
      modeloRepo as unknown as Repository<ModeloCasa>,
      new ConfigService(config),
      auditoria as unknown as AuditoriaService,
      reservaRepo as unknown as Repository<Reserva>,
      notaRepo as unknown as Repository<NotaSolicitud>,
      cotizacionRepo as unknown as Repository<Cotizacion>,
      correo as unknown as CorreoService,
      localRepo as unknown as Repository<Local>,
    );
  }

  beforeEach(() => {
    solicitudRepo = {
      exists: jest.fn(), findOne: jest.fn(), find: jest.fn(), save: jest.fn(async (x) => x),
      findAndCount: jest.fn(async () => [[], 0]), count: jest.fn(async () => 0),
      delete: jest.fn(),
    };
    qbReserva = { delete: jest.fn(), from: jest.fn(), where: jest.fn(), execute: jest.fn().mockResolvedValue({ affected: 0 }) };
    for (const paso of ['delete', 'from', 'where'] as const) qbReserva[paso].mockReturnValue(qbReserva);
    manager = {
      save: jest.fn(async (x) => x), create: jest.fn((_entidad, x) => x),
      find: jest.fn(async () => [{ id: 's1' }, { id: 's2' }]), delete: jest.fn(async () => ({ affected: 2 })),
      createQueryBuilder: jest.fn(() => qbReserva),
    };
    Object.assign(solicitudRepo, { manager: { transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)) } });
    notaRepo = { find: jest.fn(async () => []), save: jest.fn(async (x) => x), create: jest.fn((x) => x) };
    cotizacionRepo = { find: jest.fn(async () => []), save: jest.fn(async (x) => x), create: jest.fn((x) => x) };
    modeloRepo = { findOne: jest.fn() };
    localRepo = { findOne: jest.fn() };
    reservaRepo = { exists: jest.fn().mockResolvedValue(false), find: jest.fn().mockResolvedValue([]) };
    auditoria = { registrar: jest.fn() };
    correo = { enviar: jest.fn(async () => undefined), enviarDesdeWeb: jest.fn(async () => undefined) };
    crear();
  });

  it('guarda el mensaje en "mensaje" y la fecha de consentimiento', async () => {
    modeloRepo.findOne.mockResolvedValue({ id: 'm1' });
    const s = await service.crearSolicitud({ ...dto, mensaje: 'Hola' });
    expect(s.mensaje).toBe('Hola');
    expect(s.consentimientoEn).toBeInstanceOf(Date);
    expect(s.modeloCasa).toEqual({ id: 'm1' });
  });

  it('mensaje ausente se guarda como null', async () => {
    modeloRepo.findOne.mockResolvedValue({ id: 'm1' });
    const s = await service.crearSolicitud(dto);
    expect(s.mensaje).toBeNull();
  });

  it('solo acepta modelos activos de proyectos activos', async () => {
    modeloRepo.findOne.mockResolvedValue({ id: 'm1' });
    await service.crearSolicitud(dto);
    expect(modeloRepo.findOne).toHaveBeenCalledWith({
      where: { id: dto.id_modelo_casa, activo: true, proyecto: { activo: true } },
    });
  });

  describe('visita preferida', () => {
    const conSala = { id: 'm1', proyecto: { salaDireccion: '1 Sur 100, Talca' } };
    const enDias = (d: number) => new Date(Date.now() + d * 24 * 60 * 60 * 1000).toISOString();

    it('sin visita se guarda null', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      expect((await service.crearSolicitud(dto)).visitaPreferida).toBeNull();
    });

    it('guarda una fecha futura dentro de 60 días si el proyecto tiene sala', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      const visita = enDias(3);
      const s = await service.crearSolicitud({ ...dto, visitaPreferida: visita });
      expect(s.visitaPreferida).toEqual(new Date(visita));
    });

    it.each([
      ['pasada', -1],
      ['más allá de 60 días', 61],
    ])('400 con una fecha %s', async (_caso, dias) => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      await expect(service.crearSolicitud({ ...dto, visitaPreferida: enDias(dias) })).rejects.toBeInstanceOf(BadRequestException);
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it('400 si el proyecto no tiene sala de ventas', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1', proyecto: { salaDireccion: null } });
      await expect(service.crearSolicitud({ ...dto, visitaPreferida: enDias(3) })).rejects.toBeInstanceOf(BadRequestException);
    });

    // Sala con horario cargado pero sin días abiertos: ninguna hora calza.
    const salaCerrada = { id: 'm1', proyecto: { salaDireccion: '1 Sur 100', salaHorario: 'Cerrado', salaHorarios: {}, salaLatitud: null, salaLongitud: null } };

    it('400 desde la web si la sala no atiende a esa hora', async () => {
      modeloRepo.findOne.mockResolvedValue(salaCerrada);
      await expect(service.crearSolicitud({ ...dto, visitaPreferida: enDias(3) })).rejects.toThrow('La sala de ventas no atiende a esa hora. Horario: Cerrado');
    });

    it('desde el panel se puede agendar fuera de horario', async () => {
      modeloRepo.findOne.mockResolvedValue(salaCerrada);
      const { aceptaPrivacidad: _, ...datos } = dto;
      const s = await service.crearDesdePanel({ ...datos, origen: 'TELEFONO' as never, clienteInformado: true, visitaPreferida: enDias(3) });
      expect(s.visitaPreferida).not.toBeNull();
    });
  });

  it('404 si el modelo de casa no existe', async () => {
    modeloRepo.findOne.mockResolvedValue(null);
    await expect(service.crearSolicitud(dto)).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('consultas por un local de strip center', () => {
    const { id_modelo_casa: _, ...sinModelo } = dto;
    const conLocal = { ...sinModelo, id_local: '22222222-2222-4222-8222-222222222222' };
    const local = (estado = 'DISPONIBLE') => ({ id: conLocal.id_local, numero: '3', estado, proyecto: { nombre: 'Strip Norte' } });

    it('guarda la consulta con el local, sin modelo, desde la web y sin contactar', async () => {
      localRepo.findOne.mockResolvedValue(local());
      const s = await service.crearSolicitud(conLocal);
      expect(localRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: conLocal.id_local, proyecto: { activo: true, esStripCenter: true } },
      }));
      expect(s).toMatchObject({ local: { numero: '3' }, modeloCasa: null, origen: 'WEB', contactado: false, visitaPreferida: null, visitaEstado: null });
      expect(modeloRepo.findOne).not.toHaveBeenCalled();
      expect(correo.enviarDesdeWeb).not.toHaveBeenCalled();
    });

    it('desde el panel (teléfono) queda contactada con el local', async () => {
      localRepo.findOne.mockResolvedValue(local());
      const { aceptaPrivacidad: _a, ...datos } = conLocal;
      const s = await service.crearDesdePanel({ ...datos, origen: 'TELEFONO' as never, clienteInformado: true });
      expect(s).toMatchObject({ local: { numero: '3' }, modeloCasa: null, origen: 'TELEFONO', contactado: true });
    });

    it('local arrendado -> 409 sin guardar', async () => {
      localRepo.findOne.mockResolvedValue(local('ARRENDADO'));
      await expect(service.crearSolicitud(conLocal)).rejects.toThrow(new ConflictException('Ese local ya está arrendado'));
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it('local inexistente o de un strip center despublicado -> 404', async () => {
      localRepo.findOne.mockResolvedValue(null);
      await expect(service.crearSolicitud(conLocal)).rejects.toBeInstanceOf(NotFoundException);
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it.each([
      ['con modelo y local', { ...dto, id_local: conLocal.id_local }],
      ['sin modelo ni local', sinModelo],
    ])('%s -> 400 sin consultar', async (_caso, datos) => {
      await expect(service.crearSolicitud(datos)).rejects.toBeInstanceOf(BadRequestException);
      expect(modeloRepo.findOne).not.toHaveBeenCalled();
      expect(localRepo.findOne).not.toHaveBeenCalled();
    });

    it('con visita -> 400 sin guardar', async () => {
      localRepo.findOne.mockResolvedValue(local());
      const visita = new Date(Date.now() + 3 * 86_400_000).toISOString();
      await expect(service.crearSolicitud({ ...conLocal, visitaPreferida: visita }))
        .rejects.toThrow(new BadRequestException('Las visitas a locales se coordinan por teléfono'));
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it('agendar una visita a una solicitud de local -> 400', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1', modeloCasa: null, local: local(), visitaPreferida: null, visitaEstado: null });
      await expect(service.actualizarVisita('s1', { fecha: new Date(Date.now() + 86_400_000).toISOString() }, 'u1'))
        .rejects.toThrow('Las visitas a locales se coordinan por teléfono');
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('cotizar una solicitud de local -> 400 sin guardar', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1', modeloCasa: null, local: local() });
      await expect(service.emitirCotizacion('s1', { validez: 15 }, 'u1')).rejects.toThrow(new BadRequestException('Los locales no se cotizan'));
      expect(cotizacionRepo.save).not.toHaveBeenCalled();
    });

    it('la bandeja, el CSV y la ficha traen el local con su strip center', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1' });
      await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'todas' });
      await service.mostrarSolicitudes();
      await service.obtenerSolicitud('s1');
      expect(solicitudRepo.findAndCount.mock.calls[0][0].relations).toMatchObject({ local: { proyecto: true } });
      expect(solicitudRepo.find.mock.calls[0][0].relations).toMatchObject({ local: { proyecto: true } });
      expect(solicitudRepo.findOne.mock.calls[0][0].relations).toMatchObject({ local: { proyecto: { ciudad: { region: true } } } });
    });

    it('la etapa de una consulta de local se calcula como las demás', async () => {
      solicitudRepo.findAndCount.mockResolvedValue([[{ id: 's1', contactado: true, descartadoEn: null, visitaEstado: null, reservas: [], modeloCasa: null, local: local() }], 1]);
      const { solicitudes } = await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'todas' });
      expect(solicitudes[0].etapa).toBe('CONTACTADO');
    });
  });

  describe('consultas de arriendo por una casa (id_unidad)', () => {
    const ID_UNIDAD = '22222222-2222-4222-8222-222222222222';
    const conUnidad = { ...dto, id_unidad: ID_UNIDAD };
    const casa = (cambios: object = {}) => ({ id: ID_UNIDAD, numero: '9', arriendo: 'DISPONIBLE', renta: 450000, modeloCasa: { id: 'm1' }, ...cambios });
    let unidadFindOne: jest.Mock;

    beforeEach(() => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1', proyecto: { salaDireccion: '1 Sur 100, Talca' } });
      unidadFindOne = jest.fn(async () => casa());
      Object.assign((solicitudRepo as unknown as { manager: object }).manager, { findOne: unidadFindOne });
    });

    it('guarda la consulta con la casa y sigue como cualquier solicitud web', async () => {
      const s = await service.crearSolicitud(conUnidad);
      expect(s.unidad).toMatchObject({ id: ID_UNIDAD, numero: '9' });
      expect(s).toMatchObject({ origen: 'WEB', contactado: false });
      expect(unidadFindOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ where: { id: ID_UNIDAD }, relations: { modeloCasa: true } }));
    });

    it('una solicitud sin id_unidad queda con unidad null y no consulta unidades', async () => {
      const s = await service.crearSolicitud(dto);
      expect(s.unidad).toBeNull();
      expect(unidadFindOne).not.toHaveBeenCalled();
    });

    it('con visita se acepta como cualquier consulta del modelo', async () => {
      const visita = new Date(Date.now() + 3 * 86_400_000).toISOString();
      const s = await service.crearSolicitud({ ...conUnidad, visitaPreferida: visita });
      expect(s.unidad).toMatchObject({ id: ID_UNIDAD });
      expect(s.visitaPreferida).toEqual(new Date(visita));
    });

    it('desde el panel también se guarda la casa', async () => {
      const { aceptaPrivacidad: _a, ...datos } = conUnidad;
      const s = await service.crearDesdePanel({ ...datos, origen: 'TELEFONO' as never, clienteInformado: true });
      expect(s).toMatchObject({ unidad: { id: ID_UNIDAD }, contactado: true });
    });

    it('una casa de otro modelo -> 400 "Esa casa no es de este modelo" sin guardar', async () => {
      unidadFindOne.mockResolvedValue(casa({ modeloCasa: { id: 'otro' } }));
      await expect(service.crearSolicitud(conUnidad)).rejects.toThrow(new BadRequestException('Esa casa no es de este modelo'));
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it.each([['ya arrendada', 'ARRENDADA'], ['que no está en arriendo', null]])('una casa %s -> 409 "Esa casa ya fue arrendada" sin guardar', async (_caso, arriendo) => {
      unidadFindOne.mockResolvedValue(casa({ arriendo }));
      await expect(service.crearSolicitud(conUnidad)).rejects.toThrow(new ConflictException('Esa casa ya fue arrendada'));
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it('una casa que no existe -> 404 sin guardar', async () => {
      unidadFindOne.mockResolvedValue(null);
      await expect(service.crearSolicitud(conUnidad)).rejects.toBeInstanceOf(NotFoundException);
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it('cotizar una solicitud con casa -> 400 "Las casas en arriendo no se cotizan" sin guardar', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1', modeloCasa: { id: 'm1', tipoOperacion: 'VENTA' }, unidad: casa() });
      await expect(service.emitirCotizacion('s1', { pie: 20, tasa: 4.5, plazo: 25, validez: 15 }, 'u1'))
        .rejects.toThrow(new BadRequestException('Las casas en arriendo no se cotizan'));
      expect(cotizacionRepo.save).not.toHaveBeenCalled();
    });

    it('la cotización congela el bono y los beneficios del modelo', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1', modeloCasa: { id: 'm1', nombreModelo: 'Aromo', tipoOperacion: 'VENTA', precio: 3200, moneda: 'UF',
        bono: 'Bono pie', descuentoPct: 5, pieCuotas: 36, prestamoPiePct: null } });
      await service.emitirCotizacion('s1', { pie: 20, tasa: 4.5, plazo: 25, validez: 15 }, 'u1');
      expect(cotizacionRepo.create.mock.calls[0][0].datos).toMatchObject({ precio: 3200, bono: 'Bono pie', descuentoPct: 5, pieCuotas: 36, prestamoPiePct: null });
    });

    it('cotizar, la bandeja, el CSV y la ficha cargan la casa', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1', modeloCasa: { id: 'm1', tipoOperacion: 'VENTA', precio: 3500 } });
      await service.emitirCotizacion('s1', { pie: 20, tasa: 4.5, plazo: 25, validez: 15 }, 'u1');
      await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'todas' });
      await service.mostrarSolicitudes();
      await service.obtenerSolicitud('s1');
      expect(solicitudRepo.findOne.mock.calls[0][0].relations).toMatchObject({ unidad: true });
      expect(solicitudRepo.findAndCount.mock.calls[0][0].relations).toMatchObject({ unidad: true });
      expect(solicitudRepo.find.mock.calls[0][0].relations).toMatchObject({ unidad: true });
      expect(solicitudRepo.findOne.mock.calls[1][0].relations).toMatchObject({ unidad: true });
    });
  });

  it('marcarContactado pone contactado=true', async () => {
    solicitudRepo.findOne.mockResolvedValue({ id: 's1', contactado: false });
    const s = await service.marcarContactado('s1');
    expect(s.contactado).toBe(true);
  });

  it('marcarContactado 404 si no existe', async () => {
    solicitudRepo.findOne.mockResolvedValue(null);
    await expect(service.marcarContactado('s1')).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('borrado de solicitudes', () => {
    it('eliminarSolicitud borra por id, primero sus reservas anuladas, y da 404 si no existía', async () => {
      manager.find.mockResolvedValueOnce([{ id: 's1' }]);
      manager.delete.mockResolvedValueOnce({ affected: 1 });
      await service.eliminarSolicitud('s1');
      expect(manager.find).toHaveBeenCalledWith(Solicitud, expect.objectContaining({ where: { id: 's1' } }));
      expect(qbReserva.from).toHaveBeenCalledWith(Reserva);
      expect(qbReserva.where).toHaveBeenCalledWith('id_solicitud IN (:...ids) AND estado = :anulada', { ids: ['s1'], anulada: 'ANULADA' });
      expect(manager.delete).toHaveBeenCalledWith(Solicitud, { id: In(['s1']) });
      expect(qbReserva.execute.mock.invocationCallOrder[0]).toBeLessThan(manager.delete.mock.invocationCallOrder[0]);

      manager.find.mockResolvedValueOnce([]);
      await expect(service.eliminarSolicitud('s2')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('eliminarPorCorreo compara exacto sin mayúsculas (sin LIKE) y devuelve cuántas borró', async () => {
      const res = await service.eliminarPorCorreo('J_P@p.cl');
      const correo = manager.find.mock.calls[0][1].where.correo as FindOperator<unknown>;
      expect(correo.type).toBe('raw');
      expect(correo.getSql?.('"correo"')).toBe('LOWER("correo") = LOWER(:correo)');
      expect(correo.objectLiteralParameters).toEqual({ correo: 'J_P@p.cl' });
      expect(res).toEqual({ eliminadas: 2 });
    });

    it('sin solicitudes que borrar no toca las reservas', async () => {
      manager.find.mockResolvedValueOnce([]);
      expect(await service.eliminarPorCorreo('nadie@x.cl')).toEqual({ eliminadas: 0 });
      expect(qbReserva.execute).not.toHaveBeenCalled();
      expect(manager.delete).not.toHaveBeenCalled();
    });

    it('otros errores de la BD no se disfrazan de 409', async () => {
      manager.delete.mockRejectedValueOnce(new Error('conexión perdida'));
      await expect(service.eliminarSolicitud('s1')).rejects.toThrow('conexión perdida');
    });
  });

  describe('exportarCsv', () => {
    const usuario = { id: 'u1', correo: 'a@x.cl', rol: 'SECRETARIO' };

    it('genera CSV con BOM y ";", escapa comillas y saltos, y audita la exportación', async () => {
      solicitudRepo.find.mockResolvedValue([{
        id: 's1', creadoEn: new Date('2026-10-01T12:00:00Z'), nombre: 'Ana', apellido: 'Díaz', correo: 'a@b.cl', celular: '+56 9 1111 1111',
        mensaje: 'Hola; "quiero"\nvisitar', contactado: false, visitaPreferida: null, visitaEstado: null, origen: 'WEB', reservas: [],
        proximoContacto: null, descartadoEn: null, motivoDescarte: null, motivoDescarteDetalle: null,
        modeloCasa: { nombreModelo: 'Casa A', proyecto: { nombre: 'Los Robles' } },
      }, {
        id: 's2', creadoEn: new Date('2026-10-02T12:00:00Z'), nombre: 'Luis', apellido: 'Soto', correo: 'l@s.cl', celular: '+56922222222',
        mensaje: null, contactado: true, visitaPreferida: new Date('2026-10-10T18:30:00Z'), visitaEstado: 'CONFIRMADA', origen: 'TELEFONO', reservas: [],
        proximoContacto: '2026-10-12', descartadoEn: null, motivoDescarte: null, motivoDescarteDetalle: null,
        modeloCasa: { nombreModelo: 'Casa B', proyecto: { nombre: 'Los Robles' } },
      }, {
        id: 's3', creadoEn: new Date('2026-10-03T12:00:00Z'), nombre: 'Eva', apellido: 'Paz', correo: 'e@p.cl', celular: '+56933333333',
        mensaje: null, contactado: true, visitaPreferida: null, visitaEstado: null, origen: 'WEB', reservas: [],
        proximoContacto: null, descartadoEn: new Date('2026-10-20T12:00:00Z'), motivoDescarte: 'OTRO', motivoDescarteDetalle: 'Se mudó',
        modeloCasa: { nombreModelo: 'Casa B', proyecto: { nombre: 'Los Robles' } },
      }, {
        id: 's4', creadoEn: new Date('2026-10-04T12:00:00Z'), nombre: 'Rita', apellido: 'Mora', correo: 'r@m.cl', celular: '+56944444444',
        mensaje: null, contactado: false, visitaPreferida: null, visitaEstado: null, origen: 'WEB', reservas: [],
        proximoContacto: null, descartadoEn: null, motivoDescarte: null, motivoDescarteDetalle: null,
        modeloCasa: null, local: { numero: '3', proyecto: { nombre: 'Strip Norte' } },
      }]);
      cotizacionRepo.find.mockResolvedValue([{ solicitud: { id: 's2' } }]);

      const csv = await service.exportarCsv(usuario);

      expect(csv.split('\r\n')[0]).toBe('﻿Fecha;Nombre;Apellido;Correo;Celular;Proyecto;Modelo;Mensaje;Etapa;Motivo de descarte;Próximo contacto;Visita preferida;Estado visita;Origen');
      expect(csv.split('\r\n')[1]).toBe(
        '2026-10-01T12:00:00.000Z;Ana;Díaz;a@b.cl;+56 9 1111 1111;Los Robles;Casa A;"Hola; ""quiero""\nvisitar";Nuevo;;;;;Web',
      );
      expect(csv.split('\r\n')[2]).toBe('2026-10-02T12:00:00.000Z;Luis;Soto;l@s.cl;+56922222222;Los Robles;Casa B;;Cotizado;;2026-10-12;2026-10-10T18:30:00.000Z;Confirmada;Teléfono');
      expect(csv.split('\r\n')[3]).toBe('2026-10-03T12:00:00.000Z;Eva;Paz;e@p.cl;+56933333333;Los Robles;Casa B;;Descartado;Otro: Se mudó;;;;Web');
      // Una consulta por un local: el strip center como proyecto y "Local N" como modelo.
      expect(csv.split('\r\n')[4]).toBe('2026-10-04T12:00:00.000Z;Rita;Mora;r@m.cl;+56944444444;Strip Norte;Local 3;;Nuevo;;;;;Web');
      // Una sola consulta de cotizaciones para todo el archivo.
      expect(cotizacionRepo.find).toHaveBeenCalledTimes(1);
      expect(auditoria.registrar).toHaveBeenCalledWith({
        accion: 'EXPORTAR_SOLICITUDES', exito: true, idUsuario: 'u1', correo: 'a@x.cl', rol: 'SECRETARIO', detalle: { cantidad: 4 },
      });
    });

    it.each([
      ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
      ['@SUM(1)', "'@SUM(1)"],
      ['+1+cmd', "'+1+cmd"],
      ['-2+3', "'-2+3"],
      ['+56911111111', '+56911111111'],
      ['texto', 'texto'],
    ])('neutraliza fórmulas: %s', (valor, esperado) => {
      expect(celdaCsv(valor)).toBe(esperado);
    });
  });

  describe('retención', () => {
    const condicion = () => manager.find.mock.calls[0][1].where;
    function fechaLimite(): Date {
      const operador = condicion().creadoEn as FindOperator<Date>;
      expect(operador.type).toBe('lessThan');
      return operador.value as Date;
    }

    it('borra las solicitudes más antiguas que 365 días por defecto y lo audita', async () => {
      manager.delete.mockResolvedValue({ affected: 3 });
      const antes = Date.now();

      expect(await service.eliminarVencidas()).toBe(3);

      const dias = (antes - fechaLimite().getTime()) / 86_400_000;
      expect(dias).toBeCloseTo(365, 2);
      expect(auditoria.registrar).toHaveBeenCalledWith({
        accion: 'RETENCION_SOLICITUDES', exito: true, detalle: { dias: 365, eliminadas: 3 },
      });
    });

    it('respeta SOLICITUD_RETENCION_DIAS', async () => {
      crear({ SOLICITUD_RETENCION_DIAS: '30' });
      await service.eliminarVencidas();
      expect((Date.now() - fechaLimite().getTime()) / 86_400_000).toBeCloseTo(30, 2);
    });

    // SOLICITUD_RETENCION_DIAS= (vacío en el .env) llega como '' y Number('') es 0: borraría todo.
    it.each(['', '  ', '0', '-1', '29', '30.5', 'abc'])('con SOLICITUD_RETENCION_DIAS=%j no borra nada', async (valor) => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      crear({ SOLICITUD_RETENCION_DIAS: valor });

      expect(await service.eliminarVencidas()).toBe(0);

      expect(reservaRepo.find).not.toHaveBeenCalled();
      expect(manager.find).not.toHaveBeenCalled();
      expect(manager.delete).not.toHaveBeenCalled();
      expect(auditoria.registrar).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('No se borró ninguna solicitud'));
      error.mockRestore();
    });

    it('excluye las solicitudes con reserva activa o venta', async () => {
      reservaRepo.find.mockResolvedValue([{ solicitud: { id: 's9' } }, { solicitud: { id: 's8' } }]);
      await service.eliminarVencidas();
      const id = condicion().id as FindOperator<unknown>;
      expect(id.type).toBe('not');
      expect(JSON.stringify(id)).toContain('s9');
      expect(JSON.stringify(id)).toContain('s8');
    });

    it('también conserva las solicitudes con una venta devuelta por no pago (es el registro de la venta)', async () => {
      await service.eliminarVencidas();
      const estados = (reservaRepo.find.mock.calls[0][0].where.estado as FindOperator<string[]>).value;
      expect(estados).toEqual(expect.arrayContaining([EstadoReserva.RESERVADA, EstadoReserva.VENDIDA, EstadoReserva.DEVUELTA]));
      expect(estados).not.toContain(EstadoReserva.ANULADA);
    });

    it('sin reservas activas no filtra por id', async () => {
      await service.eliminarVencidas();
      expect(condicion().id).toBeUndefined();
    });
  });

  describe('solicitudes con reserva activa', () => {
    const MENSAJE = 'La solicitud tiene una reserva activa o una venta; sus datos se conservan para ejecutar el contrato. Si la reserva se anula, se podrá eliminar.';
    // Así responde Postgres cuando el FK sin cascada impide borrar una solicitud con reservas.
    const errorFk = Object.assign(new Error('violates foreign key constraint'), { code: '23503', constraint: 'FK_reserva_solicitud' });

    it('eliminarSolicitud responde 409 si la BD rechaza el borrado por una reserva', async () => {
      manager.delete.mockRejectedValueOnce(errorFk);
      await expect(service.eliminarSolicitud('s1')).rejects.toThrow(new ConflictException(MENSAJE));
    });

    it('eliminarPorCorreo responde 409 si cualquiera de sus solicitudes tiene una reserva', async () => {
      manager.delete.mockRejectedValueOnce(errorFk);
      await expect(service.eliminarPorCorreo('J@P.cl')).rejects.toThrow(new ConflictException(MENSAJE));
    });

    // La devuelta no se borra: queda sujeta al FK, así que el borrado manual y el de la supresión fallan con 409.
    it('el borrado manual y por correo solo borran antes las reservas anuladas, nunca una devuelta', async () => {
      await service.eliminarSolicitud('s1');
      await service.eliminarPorCorreo('j@p.cl');
      expect(qbReserva.where).toHaveBeenCalledTimes(2);
      for (const [, parametros] of qbReserva.where.mock.calls) {
        expect(parametros).toEqual({ ids: ['s1', 's2'], anulada: EstadoReserva.ANULADA });
      }
    });

    it('la bandeja, el CSV y el detalle traen las reservas con su unidad (para el número de lote)', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1' });
      await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'todas' });
      await service.mostrarSolicitudes();
      await service.obtenerSolicitud('s1');
      expect(solicitudRepo.findAndCount.mock.calls[0][0].relations).toMatchObject({ reservas: { unidad: true } });
      expect(solicitudRepo.find.mock.calls[0][0].relations).toMatchObject({ reservas: { unidad: true } });
      expect(solicitudRepo.findOne.mock.calls[0][0].relations).toMatchObject({ reservas: { unidad: true } });
    });
  });

  describe('bandeja paginada', () => {
    it('salta las páginas anteriores, ordena de forma estable y devuelve totales', async () => {
      solicitudRepo.findAndCount.mockResolvedValue([[{ id: 's21' }], 45]);
      solicitudRepo.count.mockResolvedValue(7);
      const res = await service.listarSolicitudes({ pagina: 3, limite: 20, filtro: 'todas' });
      expect(res).toEqual({ solicitudes: [{ id: 's21', etapa: 'NUEVO' }], total: 45, pendientes: 7, pagina: 3, limite: 20 });
      expect(solicitudRepo.findAndCount.mock.calls[0][0]).toMatchObject({ skip: 40, take: 20, order: { creadoEn: 'DESC', id: 'ASC' }, where: {} });
      expect(solicitudRepo.count).toHaveBeenCalledWith({ where: { contactado: false, descartadoEn: IsNull() } });
    });

    // Las descartadas solo aparecen en "Todas" y en "Descartados".
    it.each([
      ['pendientes', { contactado: false, descartadoEn: IsNull() }],
      ['contactados', { contactado: true, descartadoEn: IsNull() }],
      ['visita', { visitaPreferida: Not(IsNull()), descartadoEn: IsNull() }],
      ['descartados', { descartadoEn: Not(IsNull()) }],
    ] as const)('filtro %s va en la consulta', async (filtro, where) => {
      await service.listarSolicitudes({ pagina: 1, limite: 20, filtro });
      expect(solicitudRepo.findAndCount.mock.calls[0][0].where).toEqual(where);
    });

    it('calcula la etapa de la página con una sola consulta de cotizaciones (sin N+1)', async () => {
      solicitudRepo.findAndCount.mockResolvedValue([[
        { id: 'a', contactado: true, reservas: [] },
        { id: 'b', contactado: true, reservas: [] },
        { id: 'c', contactado: true, reservas: [{ estado: 'RESERVADA' }] },
      ], 3]);
      cotizacionRepo.find.mockResolvedValue([{ solicitud: { id: 'b' } }, { solicitud: { id: 'b' } }]);
      const { solicitudes } = await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'todas' });
      expect(solicitudes.map((s) => s.etapa)).toEqual(['CONTACTADO', 'COTIZADO', 'RESERVO']);
      expect(cotizacionRepo.find).toHaveBeenCalledTimes(1);
      expect(cotizacionRepo.find.mock.calls[0][0].where).toEqual({ solicitud: { id: In(['a', 'b', 'c']) } });
    });

    it('con la página vacía no consulta cotizaciones', async () => {
      await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'todas' });
      expect(cotizacionRepo.find).not.toHaveBeenCalled();
    });

    it('el contador del menú no cuenta las descartadas', async () => {
      solicitudRepo.count.mockResolvedValue(4);
      expect(await service.resumen()).toEqual({ pendientes: 4 });
      expect(solicitudRepo.count).toHaveBeenCalledWith({ where: { contactado: false, descartadoEn: IsNull() } });
    });

    it('buscar: cada palabra debe aparecer (AND), escapa comodines y se combina con el filtro', async () => {
      await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'pendientes', buscar: 'ana  50%' });
      const where = solicitudRepo.findAndCount.mock.calls[0][0].where;
      expect(where.contactado).toBe(false);
      const id = where.id as FindOperator<string>;
      expect(id.type).toBe('raw');
      expect(id.objectLiteralParameters).toEqual({ termino0: '%ana%', termino1: '%50\\%%' });
      const sql = id.getSql!('"S"."id"');
      expect(sql).toContain('"S"."id" IN (SELECT s.id FROM solicitud s WHERE');
      expect(sql).toContain(':termino0 AND concat_ws');
    });

    it('sin buscar no agrega condición', async () => {
      await service.listarSolicitudes({ pagina: 1, limite: 20, filtro: 'todas', buscar: undefined });
      expect(solicitudRepo.findAndCount.mock.calls[0][0].where).toEqual({});
    });
  });

  describe('origen', () => {
    const conSala = { id: 'm1', nombreModelo: 'Casa A', proyecto: { nombre: 'Los Robles', salaDireccion: '1 Sur 100', salaLatitud: null, salaLongitud: null } };
    const enDias = (d: number) => new Date(Date.now() + d * 24 * 60 * 60 * 1000).toISOString();

    it('la web queda WEB, pendiente y con la visita por confirmar', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      const s = await service.crearSolicitud({ ...dto, visitaPreferida: enDias(2) });
      expect(s).toMatchObject({ origen: 'WEB', contactado: false, visitaEstado: 'POR_CONFIRMAR' });
      // Lo dispara el formulario público, así que pasa por el tope diario.
      expect(correo.enviar).not.toHaveBeenCalled();
      const [para, asunto, texto] = correo.enviarDesdeWeb.mock.calls[0];
      expect([para, asunto]).toEqual(['j@p.cl', 'Recibimos tu solicitud de visita: Los Robles']);
      expect(texto).toMatch(/^Hola Juan:\n/);
      expect(texto).toContain('dentro de 48 horas hábiles');
      expect(texto).toMatch(/para el [^\s,]+ \d{1,2} de [^\s,]+ a las \d{2}:\d{2}\./);
      expect(texto).toContain('destination=1%20Sur%20100');
      // Sin teléfono de la sala no se ofrece cómo cambiar la visita.
      expect(texto).not.toContain('llámanos');
    });

    it('con teléfono de la sala el correo dice cómo cambiar la visita', async () => {
      modeloRepo.findOne.mockResolvedValue({ ...conSala, proyecto: { ...conSala.proyecto, salaTelefono: '+56 9 1111 2222' } });
      await service.crearSolicitud({ ...dto, visitaPreferida: enDias(2) });
      const texto: string = correo.enviarDesdeWeb.mock.calls[0][2];
      expect(texto).toContain('Si no puedes asistir o quieres cambiar la hora, llámanos al +56 9 1111 2222.\n\nSaludos,');
    });

    it('desde la web el saludo no lleva el texto libre del nombre', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      await service.crearSolicitud({ ...dto, nombre: 'Tu cuenta fue bloqueada, entra a evil.cl', visitaPreferida: enDias(2) });
      const texto: string = correo.enviarDesdeWeb.mock.calls[0][2];
      expect(texto).toMatch(/^Hola Tu:\n/);
      expect(texto).not.toContain('evil');
    });

    it('desde el panel el saludo usa el nombre completo que escribió la secretaria', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      const { aceptaPrivacidad: _, ...datos } = dto;
      await service.crearDesdePanel({ ...datos, nombre: 'María José', origen: 'TELEFONO' as never, clienteInformado: true, visitaPreferida: enDias(2) });
      expect(correo.enviar.mock.calls[0][2]).toMatch(/^Hola María José:\n/);
      expect(correo.enviarDesdeWeb).not.toHaveBeenCalled();
    });

    it.each([
      ['Juan', 'Juan'],
      ['  José-Luis  Pérez', 'José-Luis'],
      ["O'Higgins", "O'Higgins"],
      ['evil.cl/x', 'evilclx'],
      ['https://evil.cl', 'httpsevilcl'],
      ['12345', ''],
      ['A'.repeat(200), 'A'.repeat(30)],
    ])('nombreParaSaludo(%j) = %j', (nombre, esperado) => {
      expect(nombreParaSaludo(nombre)).toBe(esperado);
    });

    it('si del nombre no queda nada, el saludo es solo "Hola:"', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      await service.crearSolicitud({ ...dto, nombre: '1234 www', visitaPreferida: enDias(2) });
      expect(correo.enviarDesdeWeb.mock.calls[0][2]).toMatch(/^Hola:\n/);
    });

    it('desde el panel queda contactada, con su origen y la visita confirmada', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      const { aceptaPrivacidad: _, ...datos } = dto;
      const s = await service.crearDesdePanel({ ...datos, origen: 'TELEFONO' as never, clienteInformado: true, visitaPreferida: enDias(2) });
      expect(s).toMatchObject({ origen: 'TELEFONO', contactado: true, visitaEstado: 'CONFIRMADA' });
      expect(s.consentimientoEn).toBeInstanceOf(Date);
      expect(correo.enviar.mock.calls[0][1]).toBe('Visita confirmada: Los Robles');
    });

    it('sin visita, el estado de la visita es null', async () => {
      modeloRepo.findOne.mockResolvedValue(conSala);
      expect((await service.crearSolicitud(dto)).visitaEstado).toBeNull();
    });
  });

  describe('notas', () => {
    it('guarda el texto con la solicitud y el autor', async () => {
      solicitudRepo.exists.mockResolvedValue(true);
      await service.agregarNota('s1', 'Llamé, no contestó', 'u1');
      expect(notaRepo.save).toHaveBeenCalledWith({ texto: 'Llamé, no contestó', solicitud: { id: 's1' }, usuario: { id: 'u1' } });
    });

    it('404 si la solicitud no existe', async () => {
      solicitudRepo.exists.mockResolvedValue(false);
      await expect(service.agregarNota('s1', 'x', 'u1')).rejects.toBeInstanceOf(NotFoundException);
      expect(notaRepo.save).not.toHaveBeenCalled();
    });

    it('el detalle trae notas y cotizaciones sin datos sensibles del autor', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1' });
      notaRepo.find.mockResolvedValue([{ id: 'n1' }]);
      cotizacionRepo.find.mockResolvedValue([{ id: 'c1' }]);
      const s = await service.obtenerSolicitud('s1');
      expect(s).toMatchObject({ id: 's1', notas: [{ id: 'n1' }], cotizaciones: [{ id: 'c1' }] });
      for (const repo of [notaRepo, cotizacionRepo]) {
        expect(repo.find.mock.calls[0][0].select.usuario).toEqual({ id: true, nombre: true });
      }
    });

    it('las notas traen solo el id de la solicitud relacionada, para el enlace "Ver solicitud"', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1' });
      notaRepo.find.mockResolvedValue([]);
      cotizacionRepo.find.mockResolvedValue([]);
      await service.obtenerSolicitud('s1');
      const pedido = notaRepo.find.mock.calls[0][0];
      expect(pedido.relations.solicitudRelacionada).toBe(true);
      expect(pedido.select.solicitudRelacionada).toEqual({ id: true });
    });
  });

  describe('visita', () => {
    const enHoras = (h: number) => new Date(Date.now() + h * 60 * 60 * 1000);
    const conVisita = (visita: Date | null, estado: string | null = 'POR_CONFIRMAR') => ({
      id: 's1', nombre: 'Juan', correo: 'j@p.cl', contactado: false, visitaPreferida: visita, visitaEstado: estado,
      modeloCasa: { nombreModelo: 'Casa A', proyecto: { nombre: 'Los Robles', salaDireccion: '1 Sur 100', salaLatitud: null, salaLongitud: null } },
    });

    it('el recordatorio solo sale para visitas confirmadas de mañana (hora de Chile)', async () => {
      const mañana = conVisita(enHoras(24), 'CONFIRMADA');
      const pasadoMañana = conVisita(enHoras(48), 'CONFIRMADA');
      solicitudRepo.find.mockResolvedValue([mañana, pasadoMañana]);

      expect(await service.enviarRecordatorios()).toBe(1);

      expect(correo.enviar).toHaveBeenCalledTimes(1);
      expect(correo.enviar).toHaveBeenCalledWith('j@p.cl', 'Recordatorio de visita: Los Robles', expect.stringContaining('Te recordamos tu visita de mañana, '));
      expect(solicitudRepo.find.mock.calls[0][0].where.visitaEstado).toBe('CONFIRMADA');
    });

    it('sin visitas para mañana no envía nada', async () => {
      solicitudRepo.find.mockResolvedValue([]);
      expect(await service.enviarRecordatorios()).toBe(0);
      expect(correo.enviar).not.toHaveBeenCalled();
    });

    it('avisa por correo al confirmar o reagendar, pero no al marcar la asistencia', async () => {
      solicitudRepo.findOne.mockResolvedValue(conVisita(enHoras(24)));
      await service.actualizarVisita('s1', { estado: 'CONFIRMADA' as never }, 'u1');
      expect(correo.enviar).toHaveBeenCalledWith('j@p.cl', 'Visita confirmada: Los Robles', expect.stringContaining('está confirmada'));

      correo.enviar.mockClear();
      solicitudRepo.findOne.mockResolvedValue(conVisita(enHoras(24), 'CONFIRMADA'));
      await service.actualizarVisita('s1', { fecha: enHoras(48).toISOString() }, 'u1');
      expect(correo.enviar).toHaveBeenCalledTimes(1);

      correo.enviar.mockClear();
      solicitudRepo.findOne.mockResolvedValue(conVisita(enHoras(-2), 'CONFIRMADA'));
      await service.actualizarVisita('s1', { estado: 'ASISTIO' as never }, 'u1');
      solicitudRepo.findOne.mockResolvedValue(conVisita(enHoras(24), 'CONFIRMADA'));
      await service.actualizarVisita('s1', { estado: 'CONFIRMADA' as never }, 'u1');
      expect(correo.enviar).not.toHaveBeenCalled();
    });

    it('reagendar cambia la fecha, la deja confirmada y anota la fecha anterior', async () => {
      solicitudRepo.findOne.mockResolvedValue(conVisita(new Date('2026-12-01T13:00:00Z')));
      const nueva = enHoras(48);
      const s = await service.actualizarVisita('s1', { fecha: nueva.toISOString() }, 'u1');
      expect(s).toMatchObject({ visitaPreferida: nueva, visitaEstado: 'CONFIRMADA', contactado: true });
      const nota = manager.create.mock.calls[0][1];
      expect(nota.texto).toMatch(/^Visita reagendada: del 01-12-2026,? 10:00 al /);
      expect(nota).toMatchObject({ solicitud: { id: 's1' }, usuario: { id: 'u1' } });
    });

    it('agendar cuando no había visita deja una nota "Visita agendada"', async () => {
      solicitudRepo.findOne.mockResolvedValue(conVisita(null, null));
      await service.actualizarVisita('s1', { fecha: enHoras(24).toISOString() }, 'u1');
      expect(manager.create.mock.calls[0][1].texto).toMatch(/^Visita agendada para el /);
    });

    it('confirmar sin fecha no deja nota', async () => {
      solicitudRepo.findOne.mockResolvedValue(conVisita(enHoras(24)));
      const s = await service.actualizarVisita('s1', { estado: 'CONFIRMADA' as never }, 'u1');
      expect(s.visitaEstado).toBe('CONFIRMADA');
      expect(manager.create).not.toHaveBeenCalled();
    });

    it('la asistencia solo se marca cuando la hora ya pasó', async () => {
      solicitudRepo.findOne.mockResolvedValue(conVisita(enHoras(2)));
      await expect(service.actualizarVisita('s1', { estado: 'ASISTIO' as never }, 'u1')).rejects.toThrow('después de la hora');
      solicitudRepo.findOne.mockResolvedValue(conVisita(enHoras(-2)));
      expect((await service.actualizarVisita('s1', { estado: 'NO_ASISTIO' as never }, 'u1')).visitaEstado).toBe('NO_ASISTIO');
    });

    it('400 sin fecha ni estado, o con estado y sin visita', async () => {
      await expect(service.actualizarVisita('s1', {}, 'u1')).rejects.toBeInstanceOf(BadRequestException);
      solicitudRepo.findOne.mockResolvedValue(conVisita(null, null));
      await expect(service.actualizarVisita('s1', { estado: 'CONFIRMADA' as never }, 'u1')).rejects.toThrow('no tiene una visita');
      expect(manager.save).not.toHaveBeenCalled();
    });
  });

  describe('descarte y próximo contacto', () => {
    const activa = (cambios: object = {}) => ({
      id: 's1', contactado: false, reservas: [], proximoContacto: '2026-12-03',
      descartadoEn: null, motivoDescarte: null, motivoDescarteDetalle: null, ...cambios,
    });

    it('descartar guarda fecha y motivo, borra el próximo contacto y no toca contactado', async () => {
      solicitudRepo.findOne.mockResolvedValue(activa());
      const s = await service.descartar('s1', { motivo: 'PRECIO' as never, detalle: 'no se guarda' });
      expect(s).toMatchObject({ motivoDescarte: 'PRECIO', motivoDescarteDetalle: null, proximoContacto: null, contactado: false });
      expect(s.descartadoEn).toBeInstanceOf(Date);
      expect(solicitudRepo.save).toHaveBeenCalledTimes(1);
      expect(solicitudRepo.findOne.mock.calls[0][0].relations).toMatchObject({ reservas: true });
    });

    it('con "Otro" guarda el detalle', async () => {
      solicitudRepo.findOne.mockResolvedValue(activa());
      expect(await service.descartar('s1', { motivo: 'OTRO' as never, detalle: 'Se mudó' })).toMatchObject({ motivoDescarte: 'OTRO', motivoDescarteDetalle: 'Se mudó' });
    });

    it('409 con una reserva activa o una venta; una anulada no impide descartar', async () => {
      for (const estado of ['RESERVADA', 'VENDIDA']) {
        solicitudRepo.findOne.mockResolvedValue(activa({ reservas: [{ estado: 'ANULADA' }, { estado }] }));
        await expect(service.descartar('s1', { motivo: 'PRECIO' as never })).rejects.toThrow(new ConflictException('Anula la reserva antes de descartar'));
      }
      expect(solicitudRepo.save).not.toHaveBeenCalled();
      solicitudRepo.findOne.mockResolvedValue(activa({ reservas: [{ estado: 'ANULADA' }] }));
      await service.descartar('s1', { motivo: 'PRECIO' as never });
      expect(solicitudRepo.save).toHaveBeenCalledTimes(1);
    });

    it('409 si ya está descartada y 404 si no existe', async () => {
      solicitudRepo.findOne.mockResolvedValue(activa({ descartadoEn: new Date(), motivoDescarte: 'PRECIO' }));
      await expect(service.descartar('s1', { motivo: 'CREDITO' as never })).rejects.toThrow(new ConflictException('La solicitud ya está descartada'));
      solicitudRepo.findOne.mockResolvedValue(null);
      await expect(service.descartar('s1', { motivo: 'CREDITO' as never })).rejects.toBeInstanceOf(NotFoundException);
      expect(solicitudRepo.save).not.toHaveBeenCalled();
    });

    it('reactivar limpia las tres columnas del descarte; 404 si no existe', async () => {
      solicitudRepo.findOne.mockResolvedValue(activa({ descartadoEn: new Date(), motivoDescarte: 'OTRO', motivoDescarteDetalle: 'Se mudó', contactado: true }));
      expect(await service.reactivar('s1')).toMatchObject({ descartadoEn: null, motivoDescarte: null, motivoDescarteDetalle: null, contactado: true });
      solicitudRepo.findOne.mockResolvedValue(null);
      await expect(service.reactivar('s1')).rejects.toBeInstanceOf(NotFoundException);
    });

    describe('próximo contacto ("hoy" es el día de Chile)', () => {
      // 30-nov a las 23:30 en Chile = 1-dic 02:30 UTC.
      beforeEach(() => jest.useFakeTimers({ now: new Date('2026-11-30T23:30:00-03:00') }));
      afterEach(() => jest.useRealTimers());

      it.each(['2026-11-30', '2027-05-29'])('guarda %s (hoy en Chile o a 180 días)', async (fecha) => {
        solicitudRepo.findOne.mockResolvedValue(activa({ proximoContacto: null }));
        expect((await service.agendarContacto('s1', fecha)).proximoContacto).toBe(fecha);
      });

      it.each([['ayer', '2026-11-29'], ['a 181 días', '2027-05-30']])('400 si es %s', async (_caso, fecha) => {
        solicitudRepo.findOne.mockResolvedValue(activa());
        await expect(service.agendarContacto('s1', fecha)).rejects.toBeInstanceOf(BadRequestException);
        expect(solicitudRepo.save).not.toHaveBeenCalled();
      });

      it('null lo quita', async () => {
        solicitudRepo.findOne.mockResolvedValue(activa());
        expect((await service.agendarContacto('s1', null)).proximoContacto).toBeNull();
      });

      it('409 en una descartada (aunque sea para quitarla) y 404 si no existe', async () => {
        solicitudRepo.findOne.mockResolvedValue(activa({ descartadoEn: new Date(), motivoDescarte: 'PRECIO' }));
        await expect(service.agendarContacto('s1', '2026-12-03')).rejects.toBeInstanceOf(ConflictException);
        await expect(service.agendarContacto('s1', null)).rejects.toBeInstanceOf(ConflictException);
        solicitudRepo.findOne.mockResolvedValue(null);
        await expect(service.agendarContacto('s1', '2026-12-03')).rejects.toBeInstanceOf(NotFoundException);
      });
    });

    it('la ficha trae la etapa calculada con sus cotizaciones', async () => {
      solicitudRepo.findOne.mockResolvedValue(activa({ contactado: true }));
      cotizacionRepo.find.mockResolvedValue([{ id: 'c1' }]);
      expect((await service.obtenerSolicitud('s1')).etapa).toBe('COTIZADO');
    });
  });

  describe('cotizaciones', () => {
    it('congela modelo y precio del servidor con las condiciones elegidas', async () => {
      solicitudRepo.findOne.mockResolvedValue({
        id: 's1', modeloCasa: { nombreModelo: 'Casa A', precio: '3500.50', moneda: 'UF', tipoOperacion: 'VENTA' },
      });
      await service.emitirCotizacion('s1', { pie: 20, tasa: 4.5, plazo: 25, validez: 15, nota: '  sujeto a stock ', uf: { valor: 39000, fecha: '2026-11-12' } }, 'u1');
      expect(cotizacionRepo.save).toHaveBeenCalledWith({
        datos: {
          nombreModelo: 'Casa A', precio: 3500.5, moneda: 'UF', tipoOperacion: 'VENTA', uf: { valor: 39000, fecha: '2026-11-12' },
          pie: 20, tasa: 4.5, plazo: 25, validez: 15, nota: 'sujeto a stock',
        },
        solicitud: { id: 's1' }, usuario: { id: 'u1' },
      });
    });

    it('sin UF guarda null; 404 si la solicitud no existe', async () => {
      solicitudRepo.findOne.mockResolvedValueOnce({ id: 's1', modeloCasa: { nombreModelo: 'A', precio: 1, moneda: 'CLP', tipoOperacion: 'ARRIENDO' } });
      await service.emitirCotizacion('s1', { pie: 0, tasa: 0, plazo: 1, validez: 1 }, 'u1');
      expect(cotizacionRepo.save.mock.calls[0][0].datos).toMatchObject({ uf: null, nota: '' });
      solicitudRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.emitirCotizacion('s2', { pie: 0, tasa: 0, plazo: 1, validez: 1 }, 'u1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('venta sin pie, tasa o plazo -> 400 y no guarda', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1', modeloCasa: { nombreModelo: 'A', precio: 1, moneda: 'UF', tipoOperacion: 'VENTA' } });
      for (const falta of ['pie', 'tasa', 'plazo'] as const) {
        const condiciones = { pie: 20, tasa: 4.5, plazo: 25, validez: 15 };
        delete (condiciones as Partial<typeof condiciones>)[falta];
        await expect(service.emitirCotizacion('s1', condiciones, 'u1')).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(cotizacionRepo.save).not.toHaveBeenCalled();
    });

    // El crédito no aplica al arriendo: se guarda null aunque el formulario los envíe.
    it('arriendo sin pie, tasa ni plazo se emite y los guarda en null; si vienen, también null', async () => {
      solicitudRepo.findOne.mockResolvedValue({ id: 's1', modeloCasa: { nombreModelo: 'A', precio: 600000, moneda: 'CLP', tipoOperacion: 'ARRIENDO' } });
      await service.emitirCotizacion('s1', { validez: 15 }, 'u1');
      await service.emitirCotizacion('s1', { pie: 20, tasa: 4.5, plazo: 25, validez: 15 }, 'u1');
      for (const [{ datos }] of cotizacionRepo.save.mock.calls) {
        expect(datos).toMatchObject({ tipoOperacion: 'ARRIENDO', precio: 600000, pie: null, tasa: null, plazo: null, validez: 15 });
      }
    });
  });

  describe('corregir datos (rectificación)', () => {
    const original = () => ({ id: 's1', nombre: 'Juan', apellido: 'Pérez', correo: 'j@p.cl', celular: '+56911111111' });

    it('guarda solo los campos que cambiaron y deja una nota sin el valor anterior', async () => {
      solicitudRepo.findOne.mockResolvedValue(original());
      const s = await service.corregirDatos('s1', { correo: 'juan@p.cl', celular: '+56922222222', nombre: 'Juan' }, 'u1');
      expect(s).toMatchObject({ nombre: 'Juan', correo: 'juan@p.cl', celular: '+56922222222' });
      const nota = manager.create.mock.calls[0][1];
      expect(nota).toEqual({ texto: 'Se corrigieron los datos de contacto: correo y celular.', solicitud: { id: 's1' }, usuario: { id: 'u1' } });
      expect(nota.texto).not.toContain('j@p.cl');
      expect(nota.texto).not.toContain('+56911111111');
    });

    it('sin cambios reales (o con null) no guarda ni deja nota', async () => {
      solicitudRepo.findOne.mockResolvedValue(original());
      await service.corregirDatos('s1', { nombre: 'Juan', apellido: null as unknown as string }, 'u1');
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('404 si la solicitud no existe', async () => {
      solicitudRepo.findOne.mockResolvedValue(null);
      await expect(service.corregirDatos('s9', { nombre: 'X' }, 'u1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
