import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, QueryFailedError } from 'typeorm';
import { ReservaService } from './reserva.service';
import { Reserva } from './entities/reserva.entity';
import { Solicitud } from '../solicitud/entities/solicitud.entity';
import { ModeloCasa } from '../modeloCasa/entities/modeloCasa.entity';
import { Unidad } from '../unidad/entities/unidad.entity';
import { NotaSolicitud } from '../solicitud/entities/notaSolicitud.entity';
import { MotivoDescarte, OrigenSolicitud } from '../solicitud/solicitud.enum';
import { EstadoReserva } from './reserva.enum';
import { UnidadService } from '../unidad/unidad.service';

describe('ReservaService', () => {
  const ID_SOLICITUD = '11111111-1111-4111-8111-111111111111';
  const ID_UNIDAD = '22222222-2222-4222-8222-222222222222';
  const ID_USUARIO = '33333333-3333-4333-8333-333333333333';
  const ID_NUEVA = '44444444-4444-4444-8444-444444444444';
  let manager: { findOne: jest.Mock; exists: jest.Mock; save: jest.Mock; update: jest.Mock; insert: jest.Mock };
  let service: ReservaService;
  let recalcularModelo: jest.Mock;
  let modelo: { id: string; unidades: number; unidadesReservadas: number; unidadesVendidas: number };
  let unidad: { id: string; numero: string; arriendo?: string | null; proyecto: { id: string; activo: boolean }; modeloCasa: { id: string; nombreModelo: string; activo: boolean } };
  const FECHA_CONSENTIMIENTO = new Date('2026-01-05T10:00:00Z');

  function conModelo(unidades: number, reservadas: number, vendidas: number) {
    modelo = { id: 'm1', unidades, unidadesReservadas: reservadas, unidadesVendidas: vendidas };
  }

  beforeEach(() => {
    conModelo(3, 0, 0);
    unidad = { id: ID_UNIDAD, numero: '7', proyecto: { id: 'p1', activo: true }, modeloCasa: { id: 'm1', nombreModelo: 'Roble', activo: true } };
    manager = {
      findOne: jest.fn(async (entidad: unknown) => {
        if (entidad === Solicitud) return {
          id: ID_SOLICITUD, nombre: 'María', apellido: 'Pérez', correo: 'maria@correo.cl', celular: '+56911112222',
          consentimientoEn: FECHA_CONSENTIMIENTO, origen: OrigenSolicitud.SALA_VENTAS, mensaje: 'Quiero visitar',
          modeloCasa: { id: 'm1', nombreModelo: 'Roble', proyecto: { id: 'p1' } },
        };
        if (entidad === ModeloCasa) return modelo;
        if (entidad === Unidad) return unidad;
        return null;
      }),
      exists: jest.fn().mockResolvedValue(false),
      save: jest.fn(async (entidad: unknown, datos: object) => ({ id: entidad === Solicitud ? ID_NUEVA : 'r1', ...datos })),
      update: jest.fn(),
      insert: jest.fn(),
    };
    const dataSource = { transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)) };
    // El estado lo calcula UnidadService.recalcularModelo (con su propia prueba): aquí se comprueba que se llame tras mover los contadores.
    recalcularModelo = jest.fn();
    service = new ReservaService(dataSource as unknown as DataSource, { recalcularModelo } as unknown as UnidadService);
  });

  const dto = { id_solicitud: ID_SOLICITUD, rut: '12345678-5', id_unidad: ID_UNIDAD };
  // La primera comprobación de reserva activa es la de la solicitud y la segunda la de la unidad.
  const unidadOcupada = () => manager.exists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

  describe('crear', () => {
    it('con la unidad libre del mismo modelo guarda la reserva con la unidad y suma 1 a reservadas', async () => {
      const { reserva, idSolicitud } = await service.crear(dto, ID_USUARIO);
      expect(reserva).toMatchObject({ rut: '12345678-5', estado: EstadoReserva.RESERVADA, solicitud: { id: ID_SOLICITUD }, lote: '7' });
      expect(reserva.unidad).toEqual({ id: ID_UNIDAD, numero: '7' });
      expect(idSolicitud).toBe(ID_SOLICITUD);
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidadesReservadas: 1 });
      expect(recalcularModelo).toHaveBeenCalledWith(manager, 'm1');
      expect(manager.update.mock.invocationCallOrder[0]).toBeLessThan(recalcularModelo.mock.invocationCallOrder[0]);
    });

    it('una solicitud de un local -> 400 sin bloquear ningún modelo ni guardar', async () => {
      manager.findOne.mockResolvedValueOnce({ id: ID_SOLICITUD, modeloCasa: null, local: { id: 'l1' } });
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new BadRequestException('Los locales no se reservan; márcalo arrendado en Locales'));
      expect(manager.findOne).toHaveBeenCalledTimes(1);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('una consulta de arriendo (con casa) -> 400 sin bloquear ningún modelo ni guardar', async () => {
      manager.findOne.mockResolvedValueOnce({ id: ID_SOLICITUD, modeloCasa: { id: 'm1', proyecto: { id: 'p1' } }, unidad: { id: ID_UNIDAD, numero: '9' } });
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new BadRequestException('Las consultas de arriendo no se reservan: marca la casa arrendada'));
      expect(manager.findOne).toHaveBeenCalledTimes(1);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('la solicitud se carga con su casa', async () => {
      await service.crear(dto, ID_USUARIO);
      expect(manager.findOne.mock.calls[0][1].relations).toMatchObject({ unidad: true });
    });

    it('el último cupo suma la reservada y recalcula el estado del modelo', async () => {
      conModelo(3, 2, 0);
      await service.crear(dto, ID_USUARIO);
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidadesReservadas: 3 });
      expect(recalcularModelo).toHaveBeenCalledWith(manager, 'm1');
    });

    it('con la unidad libre pero los contadores sin cupo lanza 409 sin guardar ni dar 500 (contadores desfasados)', async () => {
      conModelo(2, 1, 1);
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new ConflictException('No quedan unidades de este modelo'));
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
      expect(recalcularModelo).not.toHaveBeenCalled();
    });

    it('con una reserva activa previa en la solicitud lanza ConflictException', async () => {
      manager.exists.mockResolvedValue(true);
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new ConflictException('La solicitud ya tiene una reserva activa'));
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('una solicitud descartada no se reserva hasta reactivarla', async () => {
      manager.findOne.mockResolvedValueOnce({ id: ID_SOLICITUD, modeloCasa: { id: 'm1', proyecto: { id: 'p1' } }, descartadoEn: new Date() });
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new ConflictException('Reactiva la solicitud antes de reservar'));
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('con solicitud inexistente lanza NotFoundException', async () => {
      manager.findOne.mockResolvedValueOnce(null);
      await expect(service.crear(dto, ID_USUARIO)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('con unidad inexistente lanza 404 sin bloquear ni guardar', async () => {
      manager.findOne.mockImplementation(async (entidad: unknown) => (entidad === Solicitud ? { id: ID_SOLICITUD, modeloCasa: { id: 'm1', proyecto: { id: 'p1' } } } : null));
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new NotFoundException('Unidad no encontrada'));
      expect(manager.findOne).not.toHaveBeenCalledWith(ModeloCasa, expect.anything());
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('una unidad de otro proyecto -> 400 sin guardar', async () => {
      unidad.proyecto = { id: 'p2', activo: true };
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new BadRequestException('Ese lote no es de este proyecto'));
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('una unidad ocupada -> 409 "Esa unidad ya fue reservada" sin guardar', async () => {
      unidadOcupada();
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new ConflictException('Esa unidad ya fue reservada'));
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each(['DISPONIBLE', 'ARRENDADA'])('una casa en arriendo (%s) -> 409 "Esa casa está en arriendo" sin guardar', async (arriendo) => {
      unidad.arriendo = arriendo;
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new ConflictException('Esa casa está en arriendo'));
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
      expect(recalcularModelo).not.toHaveBeenCalled();
    });

    it('si el índice único rechaza la reserva (23505 de UQ_reserva_unidad_activa) responde el mismo 409', async () => {
      const error = new QueryFailedError('INSERT', [], Object.assign(new Error('duplicado'), { code: '23505', constraint: 'UQ_reserva_unidad_activa' }));
      manager.save.mockRejectedValueOnce(error);
      await expect(service.crear(dto, ID_USUARIO)).rejects.toThrow(new ConflictException('Esa unidad ya fue reservada'));
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('un error de la BD que no es de ese índice se propaga tal cual', async () => {
      const error = new QueryFailedError('INSERT', [], Object.assign(new Error('otro'), { code: '23505', constraint: 'otro_indice' }));
      manager.save.mockRejectedValueOnce(error);
      await expect(service.crear(dto, ID_USUARIO)).rejects.toBe(error);
    });

    describe('lote de otro modelo', () => {
      const conOtroModelo = { ...dto, otroModelo: true };
      const modeloLingue = { id: 'm2', unidades: 5, unidadesReservadas: 1, unidadesVendidas: 0 };

      beforeEach(() => {
        unidad.numero = '12';
        unidad.modeloCasa = { id: 'm2', nombreModelo: 'Lingue', activo: true };
        // Se bloquea el modelo de la unidad (Lingue), no el de la solicitud.
        manager.findOne.mockImplementation(async (entidad: unknown, opciones: { where: { id: string } }) => {
          if (entidad === Solicitud) return {
            id: ID_SOLICITUD, nombre: 'María', apellido: 'Pérez', correo: 'maria@correo.cl', celular: '+56911112222',
            consentimientoEn: FECHA_CONSENTIMIENTO, origen: OrigenSolicitud.SALA_VENTAS, mensaje: 'Quiero visitar',
            visitaPreferida: new Date(), proximoContacto: '2026-12-20',
            modeloCasa: { id: 'm1', nombreModelo: 'Roble', proyecto: { id: 'p1' } },
          };
          if (entidad === ModeloCasa) return opciones.where.id === 'm2' ? modeloLingue : modelo;
          if (entidad === Unidad) return unidad;
          return null;
        });
      });

      it('sin otroModelo -> 409 OTRO_MODELO con el modelo y el texto, sin guardar', async () => {
        const error = await service.crear(dto, ID_USUARIO).catch((e) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getResponse()).toEqual({
          codigo: 'OTRO_MODELO', message: 'El lote 12 es del modelo Lingue', modelo: { id: 'm2', nombreModelo: 'Lingue' },
        });
        expect(manager.save).not.toHaveBeenCalled();
        expect(manager.insert).not.toHaveBeenCalled();
      });

      it('con otroModelo crea la solicitud nueva con los datos del cliente, el modelo de la unidad y contactado', async () => {
        await service.crear(conOtroModelo, ID_USUARIO);
        const [, nueva] = manager.save.mock.calls.find(([entidad]) => entidad === Solicitud)!;
        expect(nueva).toEqual({
          nombre: 'María', apellido: 'Pérez', correo: 'maria@correo.cl', celular: '+56911112222',
          consentimientoEn: FECHA_CONSENTIMIENTO, origen: OrigenSolicitud.SALA_VENTAS, contactado: true,
          mensaje: null, visitaPreferida: null, visitaEstado: null, proximoContacto: null, modeloCasa: unidad.modeloCasa,
        });
      });

      it('guarda la reserva en la solicitud nueva y devuelve su id', async () => {
        const { reserva, idSolicitud } = await service.crear(conOtroModelo, ID_USUARIO);
        expect(idSolicitud).toBe(ID_NUEVA);
        expect(reserva).toMatchObject({ rut: '12345678-5', estado: EstadoReserva.RESERVADA, solicitud: { id: ID_NUEVA }, lote: '12' });
        expect(reserva.unidad).toEqual({ id: ID_UNIDAD, numero: '12' });
      });

      it('actualiza solo los contadores del modelo de la unidad', async () => {
        await service.crear(conOtroModelo, ID_USUARIO);
        expect(manager.update).toHaveBeenCalledTimes(1);
        expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm2', { unidadesReservadas: 2 });
        expect(recalcularModelo).toHaveBeenCalledTimes(1);
        expect(recalcularModelo).toHaveBeenCalledWith(manager, 'm2');
        expect(manager.findOne).not.toHaveBeenCalledWith(ModeloCasa, expect.objectContaining({ where: { id: 'm1' } }));
      });

      it('agrega una nota en cada solicitud, firmada por el usuario y con la otra solicitud enlazada', async () => {
        await service.crear(conOtroModelo, ID_USUARIO);
        expect(manager.insert).toHaveBeenCalledWith(NotaSolicitud, [
          { texto: 'Reservó el lote 12 del modelo Lingue en otra solicitud', solicitud: { id: ID_SOLICITUD }, usuario: { id: ID_USUARIO }, solicitudRelacionada: { id: ID_NUEVA } },
          { texto: 'Creada desde la solicitud por Roble al reservar el lote 12', solicitud: { id: ID_NUEVA }, usuario: { id: ID_USUARIO }, solicitudRelacionada: { id: ID_SOLICITUD } },
        ]);
      });

      it('no revisa la reserva activa de la solicitud original, solo la de la unidad', async () => {
        await service.crear(conOtroModelo, ID_USUARIO);
        expect(manager.exists).toHaveBeenCalledTimes(1);
        expect(manager.exists).toHaveBeenCalledWith(Reserva, { where: { unidad: { id: ID_UNIDAD }, estado: expect.anything() } });
      });

      it('con la unidad ocupada -> 409 sin crear la solicitud ni las notas', async () => {
        manager.exists.mockResolvedValueOnce(true);
        await expect(service.crear(conOtroModelo, ID_USUARIO)).rejects.toThrow(new ConflictException('Esa unidad ya fue reservada'));
        expect(manager.save).not.toHaveBeenCalled();
        expect(manager.insert).not.toHaveBeenCalled();
      });

      it('si el modelo de la unidad está en borrador -> 400 sin bloquear ni guardar nada', async () => {
        unidad.modeloCasa.activo = false;
        await expect(service.crear(conOtroModelo, ID_USUARIO)).rejects.toThrow(new BadRequestException('Ese modelo está en borrador'));
        expect(manager.findOne).not.toHaveBeenCalledWith(ModeloCasa, expect.anything());
        expect(manager.save).not.toHaveBeenCalled();
      });

      it('si el proyecto está inactivo -> 400 "Ese modelo está en borrador"', async () => {
        unidad.proyecto.activo = false;
        await expect(service.crear(conOtroModelo, ID_USUARIO)).rejects.toThrow(new BadRequestException('Ese modelo está en borrador'));
        expect(manager.save).not.toHaveBeenCalled();
      });

      it('con la solicitud original descartada -> 409 de siempre', async () => {
        manager.findOne.mockResolvedValueOnce({ id: ID_SOLICITUD, modeloCasa: { id: 'm1', proyecto: { id: 'p1' } }, descartadoEn: new Date() });
        await expect(service.crear(conOtroModelo, ID_USUARIO)).rejects.toThrow(new ConflictException('Reactiva la solicitud antes de reservar'));
        expect(manager.save).not.toHaveBeenCalled();
      });

      it('si el índice único rechaza la reserva, el error sale de la transacción (se deshace la solicitud nueva)', async () => {
        const error = new QueryFailedError('INSERT', [], Object.assign(new Error('duplicado'), { code: '23505', constraint: 'UQ_reserva_unidad_activa' }));
        manager.save.mockImplementation(async (entidad: unknown, datos: object) => {
          if (entidad === Reserva) throw error;
          return { id: ID_NUEVA, ...datos };
        });
        await expect(service.crear(conOtroModelo, ID_USUARIO)).rejects.toThrow(new ConflictException('Esa unidad ya fue reservada'));
        expect(manager.insert).not.toHaveBeenCalled();
      });

      it('con otroModelo pero la unidad del mismo modelo, es una reserva normal', async () => {
        unidad.modeloCasa = { id: 'm1', nombreModelo: 'Roble', activo: true };
        const { idSolicitud } = await service.crear(conOtroModelo, ID_USUARIO);
        expect(idSolicitud).toBe(ID_SOLICITUD);
        expect(manager.insert).not.toHaveBeenCalled();
      });
    });

    it('revisa la reserva activa después de bloquear el modelo (dos POST simultáneos se serializan)', async () => {
      await service.crear(dto, ID_USUARIO);
      const bloqueo = manager.findOne.mock.calls.findIndex(([entidad]) => entidad === ModeloCasa);
      expect(manager.findOne.mock.invocationCallOrder[bloqueo]).toBeLessThan(manager.exists.mock.invocationCallOrder[0]);
    });

    it('bloquea primero el modelo y después la unidad, los dos sin relaciones eager', async () => {
      await service.crear(dto, ID_USUARIO);
      const bloqueo = { lock: { mode: 'pessimistic_write' }, loadEagerRelations: false };
      expect(manager.findOne).toHaveBeenCalledWith(ModeloCasa, expect.objectContaining({ where: { id: 'm1' }, ...bloqueo }));
      expect(manager.findOne).toHaveBeenCalledWith(Unidad, expect.objectContaining({ where: { id: ID_UNIDAD }, ...bloqueo }));
      const orden = (entidad: unknown, bloqueado: boolean) => manager.findOne.mock.invocationCallOrder[
        manager.findOne.mock.calls.findIndex(([e, opciones]) => e === entidad && Boolean(opciones.lock) === bloqueado)];
      expect(orden(ModeloCasa, true)).toBeLessThan(orden(Unidad, true));
    });
  });

  describe('cambiarEstado', () => {
    function conReserva(estado: EstadoReserva) {
      manager.findOne.mockImplementation(async (entidad: unknown) => {
        if (entidad === Reserva) return { id: 'r1', estado, solicitud: { modeloCasa: { id: 'm1' } } };
        if (entidad === ModeloCasa) return modelo;
        return null;
      });
    }

    it('VENDIDA mueve de reservadas a vendidas', async () => {
      conModelo(3, 1, 2);
      conReserva(EstadoReserva.RESERVADA);
      const reserva = await service.cambiarEstado('r1', EstadoReserva.VENDIDA);
      expect(reserva.estado).toBe(EstadoReserva.VENDIDA);
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidadesReservadas: 0, unidadesVendidas: 3 });
      expect(recalcularModelo).toHaveBeenCalledWith(manager, 'm1');
    });

    it('ANULADA libera el cupo', async () => {
      conModelo(3, 3, 0);
      conReserva(EstadoReserva.RESERVADA);
      await service.cambiarEstado('r1', EstadoReserva.ANULADA);
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidadesReservadas: 2, unidadesVendidas: 0 });
      expect(recalcularModelo).toHaveBeenCalledWith(manager, 'm1');
    });

    it('bloquea el modelo sin relaciones eager', async () => {
      conReserva(EstadoReserva.RESERVADA);
      conModelo(3, 1, 0);
      await service.cambiarEstado('r1', EstadoReserva.ANULADA);
      expect(manager.findOne).toHaveBeenCalledWith(ModeloCasa, expect.objectContaining({
        lock: { mode: 'pessimistic_write' }, loadEagerRelations: false,
      }));
    });

    it.each([EstadoReserva.VENDIDA, EstadoReserva.ANULADA])('desde %s lanza BadRequestException', async (actual) => {
      conReserva(actual);
      await expect(service.cambiarEstado('r1', EstadoReserva.ANULADA)).rejects.toThrow(new BadRequestException('Esta reserva ya está vendida o anulada y no se puede cambiar.'));
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('relee el estado tras el bloqueo: si otra transacción ya la cerró, no mueve contadores', async () => {
      conModelo(3, 0, 1);
      let lecturas = 0;
      manager.findOne.mockImplementation(async (entidad: unknown) => {
        if (entidad === Reserva) return { id: 'r1', estado: lecturas++ === 0 ? EstadoReserva.RESERVADA : EstadoReserva.VENDIDA, solicitud: { modeloCasa: { id: 'm1' } } };
        if (entidad === ModeloCasa) return modelo;
        return null;
      });
      await expect(service.cambiarEstado('r1', EstadoReserva.ANULADA)).rejects.toThrow(new BadRequestException('Esta reserva ya está vendida o anulada y no se puede cambiar.'));
      expect(manager.update).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('de una reserva inexistente lanza NotFoundException', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.cambiarEstado('r1', EstadoReserva.VENDIDA)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('devolver', () => {
    const MENSAJE = 'Solo una venta se puede marcar devuelta';
    let solicitud: { id: string; descartadoEn: Date | null; modeloCasa: { id: string; nombreModelo: string } };
    let estadoActual: EstadoReserva;

    function conVenta(opciones: { estado?: EstadoReserva; numero?: string | null; descartadoEn?: Date | null } = {}) {
      const { estado = EstadoReserva.VENDIDA, numero = '9', descartadoEn = null } = opciones;
      estadoActual = estado;
      solicitud = { id: ID_SOLICITUD, descartadoEn, modeloCasa: { id: 'm1', nombreModelo: 'Roble' } };
      manager.findOne.mockImplementation(async (entidad: unknown) => {
        if (entidad === Reserva) return { id: 'r1', estado: estadoActual, solicitud, unidad: numero === null ? null : { id: ID_UNIDAD, numero } };
        if (entidad === ModeloCasa) return modelo;
        return null;
      });
    }
    const actualiza = (entidad: unknown) => manager.update.mock.calls.filter(([e]) => e === entidad);

    it('pasa la venta a DEVUELTA, baja una vendida, recalcula el modelo y deja la nota', async () => {
      conModelo(3, 0, 2);
      conVenta();
      const reserva = await service.devolver('r1', ID_USUARIO);
      expect(reserva.estado).toBe(EstadoReserva.DEVUELTA);
      expect(reserva.lote).toBe('9');
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidadesVendidas: 1 });
      expect(recalcularModelo).toHaveBeenCalledWith(manager, 'm1');
      expect(manager.insert).toHaveBeenCalledWith(NotaSolicitud, {
        texto: 'Casa 9 devuelta por no pago', solicitud: { id: ID_SOLICITUD }, usuario: { id: ID_USUARIO },
      });
    });

    it('descarta la solicitud con el motivo DEVUELTA y sin próximo contacto', async () => {
      conModelo(3, 0, 1);
      conVenta();
      await service.devolver('r1', ID_USUARIO);
      expect(manager.update).toHaveBeenCalledWith(Solicitud, ID_SOLICITUD, {
        descartadoEn: expect.any(Date), motivoDescarte: MotivoDescarte.DEVUELTA, motivoDescarteDetalle: null, proximoContacto: null,
      });
    });

    it('si la solicitud ya estaba descartada no se toca, pero la reserva se devuelve igual', async () => {
      conModelo(3, 0, 1);
      conVenta({ descartadoEn: new Date('2026-12-01T10:00:00Z') });
      const reserva = await service.devolver('r1', ID_USUARIO);
      expect(reserva.estado).toBe(EstadoReserva.DEVUELTA);
      expect(actualiza(Solicitud)).toEqual([]);
      expect(manager.insert).toHaveBeenCalledTimes(1);
    });

    it('una reserva sin unidad deja la nota "Venta devuelta por no pago"', async () => {
      conModelo(3, 0, 1);
      conVenta({ numero: null });
      await service.devolver('r1', ID_USUARIO);
      expect(manager.insert).toHaveBeenCalledWith(NotaSolicitud, expect.objectContaining({ texto: 'Venta devuelta por no pago' }));
    });

    it.each([EstadoReserva.RESERVADA, EstadoReserva.ANULADA, EstadoReserva.DEVUELTA])('desde %s lanza 409 sin cambiar nada', async (estado) => {
      conModelo(3, 1, 1);
      conVenta({ estado });
      await expect(service.devolver('r1', ID_USUARIO)).rejects.toThrow(new ConflictException(MENSAJE));
      expect(manager.update).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.insert).not.toHaveBeenCalled();
      expect(recalcularModelo).not.toHaveBeenCalled();
    });

    it('relee el estado con el modelo bloqueado: la segunda devolución sobre la misma reserva da 409 y baja una sola vez', async () => {
      conModelo(3, 0, 1);
      conVenta();
      // La primera lectura de cada llamada es anterior al bloqueo y ve VENDIDA; la relectura ve el estado real.
      let lecturas = 0;
      manager.findOne.mockImplementation(async (entidad: unknown) => {
        if (entidad === Reserva) {
          const estado = lecturas++ % 2 === 0 ? EstadoReserva.VENDIDA : estadoActual;
          return { id: 'r1', estado, solicitud, unidad: { id: ID_UNIDAD, numero: '9' } };
        }
        if (entidad === ModeloCasa) return modelo;
        return null;
      });
      manager.save.mockImplementation(async (_entidad: unknown, datos: { estado: EstadoReserva }) => {
        estadoActual = datos.estado;
        return datos;
      });
      await service.devolver('r1', ID_USUARIO);
      await expect(service.devolver('r1', ID_USUARIO)).rejects.toThrow(new ConflictException(MENSAJE));
      expect(actualiza(ModeloCasa)).toHaveLength(1);
      expect(recalcularModelo).toHaveBeenCalledTimes(1);
      expect(manager.insert).toHaveBeenCalledTimes(1);
    });

    it('bloquea el modelo sin relaciones eager antes de revisar el estado', async () => {
      conModelo(3, 0, 1);
      conVenta();
      await service.devolver('r1', ID_USUARIO);
      expect(manager.findOne).toHaveBeenCalledWith(ModeloCasa, expect.objectContaining({
        where: { id: 'm1' }, lock: { mode: 'pessimistic_write' }, loadEagerRelations: false,
      }));
      const bloqueo = manager.findOne.mock.calls.findIndex(([entidad]) => entidad === ModeloCasa);
      const relectura = manager.findOne.mock.calls.findIndex(([entidad], i) => entidad === Reserva && i > bloqueo);
      expect(relectura).toBeGreaterThan(bloqueo);
    });

    it('de una reserva inexistente lanza 404', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.devolver('r1', ID_USUARIO)).rejects.toThrow(new NotFoundException('Reserva no encontrada'));
    });
  });
});
