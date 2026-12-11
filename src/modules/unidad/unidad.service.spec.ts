import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, QueryFailedError } from 'typeorm';
import { UnidadService } from './unidad.service';
import { Unidad } from './entities/unidad.entity';
import { Reserva } from '../reserva/entities/reserva.entity';
import { ModeloCasa } from '../modeloCasa/entities/modeloCasa.entity';
import { Proyecto } from '../proyecto/entities/proyecto.entity';

describe('UnidadService', () => {
  type Modelo = { id: string; unidades: number; unidadesReservadas: number; unidadesVendidas: number; unidadesArriendo: number; proyecto: { id: string } };
  let manager: { find: jest.Mock; findOne: jest.Mock; exists: jest.Mock; count: jest.Mock; insert: jest.Mock; update: jest.Mock; delete: jest.Mock };
  let service: UnidadService;
  let modelo: Modelo;
  // Números ya usados en el proyecto, y unidades del modelo.
  let numerosDelProyecto: string[];

  const conModelo = (unidades: number, reservadas = 0, vendidas = 0, enArriendo = 0) => {
    modelo = { id: 'm1', unidades, unidadesReservadas: reservadas, unidadesVendidas: vendidas, unidadesArriendo: enArriendo, proyecto: { id: 'p1' } };
  };

  beforeEach(() => {
    conModelo(2);
    numerosDelProyecto = ['1', '2'];
    manager = {
      find: jest.fn(async (entidad: unknown) => (entidad === Unidad ? numerosDelProyecto.map((numero) => ({ numero })) : [])),
      findOne: jest.fn(async (entidad: unknown) => (entidad === ModeloCasa ? modelo : null)),
      exists: jest.fn().mockResolvedValue(false),
      count: jest.fn().mockResolvedValue(0),
      insert: jest.fn(),
      // Como la BD: lo que se actualiza lo ve la lectura siguiente de la misma transacción.
      update: jest.fn(async (entidad: unknown, _id: string, cambios: object) => { if (entidad === ModeloCasa) Object.assign(modelo, cambios); }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const dataSource = { transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)), manager };
    service = new UnidadService(dataSource as unknown as DataSource);
  });

  const insertados = () => manager.insert.mock.calls[0][1] as { numero: string; piso: number | null }[];
  const ordenDe = (mock: jest.Mock, indice: number) => mock.mock.invocationCallOrder[indice];

  describe('crearParaModelo', () => {
    it('una casa toma los siguientes números del proyecto y suma al total', async () => {
      await expect(service.crearParaModelo(manager as never, modelo as unknown as ModeloCasa, { cantidad: 2 })).resolves.toBe(4);
      expect(insertados()).toEqual([
        { modeloCasa: { id: 'm1' }, proyecto: { id: 'p1' }, numero: '3', piso: null },
        { modeloCasa: { id: 'm1' }, proyecto: { id: 'p1' }, numero: '4', piso: null },
      ]);
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidades: 4 });
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { estado: 'DISPONIBLE' });
    });

    it('un departamento crea piso + terminación con su piso', async () => {
      conModelo(0);
      await expect(service.crearParaModelo(manager as never, modelo as unknown as ModeloCasa, { pisoDesde: 1, pisoHasta: 2, terminacion: '01' })).resolves.toBe(2);
      expect(insertados()).toMatchObject([{ numero: '101', piso: 1 }, { numero: '201', piso: 2 }]);
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidades: 2 });
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { estado: 'DISPONIBLE' });
    });

    it('recalcula el estado con las reservadas y vendidas del modelo', async () => {
      conModelo(1, 1, 0);
      await service.crearParaModelo(manager as never, modelo as unknown as ModeloCasa, { cantidad: 1 });
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidades: 2 });
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { estado: 'DISPONIBLE' });
    });

    it('más de 9999 unidades en el modelo -> 400 sin insertar', async () => {
      conModelo(9990);
      await expect(service.crearParaModelo(manager as never, modelo as unknown as ModeloCasa, { cantidad: 10 }))
        .rejects.toThrow(new BadRequestException('Un modelo no puede tener más de 9999 unidades'));
      expect(manager.insert).not.toHaveBeenCalled();
    });

    it('número repetido en el proyecto, aunque cambien las mayúsculas -> 409 sin insertar', async () => {
      numerosDelProyecto = ['1A'];
      await expect(service.crearParaModelo(manager as never, modelo as unknown as ModeloCasa, { pisoDesde: 1, pisoHasta: 1, terminacion: 'a' }))
        .rejects.toThrow(new ConflictException('El número 1a ya existe en este proyecto'));
      expect(manager.insert).not.toHaveBeenCalled();
    });

    it('si el índice único rechaza el insert (carrera) también responde ese 409', async () => {
      manager.insert.mockRejectedValue(new QueryFailedError('INSERT', [], Object.assign(new Error('duplicado'), {
        code: '23505', constraint: 'UQ_unidad_proyecto_numero', detail: 'Key (id_proyecto, lower(numero::text))=(p1, 3) already exists.',
      })));
      await expect(service.crearParaModelo(manager as never, modelo as unknown as ModeloCasa, { cantidad: 1 }))
        .rejects.toThrow(new ConflictException('El número 3 ya existe en este proyecto'));
    });

    it('otro error de la BD sigue igual', async () => {
      const error = new QueryFailedError('INSERT', [], Object.assign(new Error('otro'), { code: '23503' }));
      manager.insert.mockRejectedValue(error);
      await expect(service.crearParaModelo(manager as never, modelo as unknown as ModeloCasa, { cantidad: 1 })).rejects.toBe(error);
    });
  });

  describe('recalcularModelo', () => {
    const contar = () => manager.count.mock.calls[0];

    it('guarda DISPONIBLE si no quedan libres pero hay una casa disponible para arrendar', async () => {
      conModelo(10, 0, 9, 1);
      manager.count.mockResolvedValue(1);
      await service.recalcularModelo(manager as never, 'm1');
      expect(contar()).toEqual([Unidad, { where: { modeloCasa: { id: 'm1' }, arriendo: 'DISPONIBLE' } }]);
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { estado: 'DISPONIBLE' });
    });

    it('sin casas disponibles para arrendar, la última vendida deja el modelo VENDIDO', async () => {
      conModelo(10, 0, 9, 1);
      await service.recalcularModelo(manager as never, 'm1');
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { estado: 'VENDIDO' });
    });

    it('con reservadas y una casa en arriendo ocupada queda RESERVADO', async () => {
      conModelo(10, 1, 8, 1);
      await service.recalcularModelo(manager as never, 'm1');
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { estado: 'RESERVADO' });
    });

    it('lee los contadores con el manager de la transacción y sin relaciones', async () => {
      await service.recalcularModelo(manager as never, 'm1');
      expect(manager.findOne).toHaveBeenCalledWith(ModeloCasa, { where: { id: 'm1' }, loadEagerRelations: false });
    });

    it('un modelo inexistente -> 404 sin guardar', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.recalcularModelo(manager as never, 'm1')).rejects.toBeInstanceOf(NotFoundException);
      expect(manager.update).not.toHaveBeenCalled();
    });
  });

  describe('agregar', () => {
    it('bloquea el modelo antes de insertar y devuelve la lista del modelo', async () => {
      const lista = jest.spyOn(service, 'listarDeModelo').mockResolvedValue([]);
      await expect(service.agregar('m1', { cantidad: 1 })).resolves.toEqual([]);
      expect(manager.findOne).toHaveBeenCalledWith(ModeloCasa, expect.objectContaining({ where: { id: 'm1' }, lock: { mode: 'pessimistic_write' }, loadEagerRelations: false }));
      expect(ordenDe(manager.findOne, 0)).toBeLessThan(ordenDe(manager.insert, 0));
      expect(lista).toHaveBeenCalledWith('m1');
    });

    it('un modelo inexistente -> 404', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.agregar('m1', { cantidad: 1 })).rejects.toBeInstanceOf(NotFoundException);
      expect(manager.insert).not.toHaveBeenCalled();
    });
  });

  describe('actualizar', () => {
    const unidad = () => ({ id: 'u1', numero: '5', piso: null, modeloCasa: { id: 'm1' }, proyecto: { id: 'p1' } });
    beforeEach(() => {
      manager.findOne.mockImplementation(async (entidad: unknown, opciones: { where: { numero?: unknown } }) => {
        if (entidad === ModeloCasa) return modelo;
        return opciones.where.numero ? null : unidad();
      });
      manager.update = jest.fn();
    });

    it('cambia número y piso', async () => {
      const guardar = jest.fn(async (_e: unknown, u: object) => u);
      (manager as unknown as { save: jest.Mock }).save = guardar;
      await expect(service.actualizar('u1', { numero: '7', piso: 3 })).resolves.toMatchObject({ id: 'u1', numero: '7', piso: 3 });
      expect(guardar).toHaveBeenCalled();
    });

    it('un número que ya existe en el proyecto -> 409 sin guardar', async () => {
      const guardar = jest.fn();
      (manager as unknown as { save: jest.Mock }).save = guardar;
      manager.findOne.mockImplementation(async (entidad: unknown, opciones: { where: { numero?: unknown } }) => {
        if (entidad === ModeloCasa) return modelo;
        return opciones.where.numero ? { id: 'otra' } : unidad();
      });
      await expect(service.actualizar('u1', { numero: '7' })).rejects.toThrow(new ConflictException('El número 7 ya existe en este proyecto'));
      expect(guardar).not.toHaveBeenCalled();
    });

    it('una unidad inexistente -> 404', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.actualizar('u1', { numero: '7' })).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('eliminar', () => {
    beforeEach(() => {
      manager.findOne.mockImplementation(async (entidad: unknown) => (entidad === ModeloCasa ? modelo : { id: 'u1', modeloCasa: { id: 'm1' } }));
    });

    it('una unidad libre se borra y resta 1 al modelo, con el modelo bloqueado primero', async () => {
      conModelo(3, 1, 1);
      await service.eliminar('u1');
      expect(manager.delete).toHaveBeenCalledWith(Unidad, 'u1');
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { unidades: 2 });
      expect(manager.update).toHaveBeenCalledWith(ModeloCasa, 'm1', { estado: 'RESERVADO' });
      const bloqueo = manager.findOne.mock.calls.findIndex(([entidad]) => entidad === ModeloCasa);
      expect(ordenDe(manager.findOne, bloqueo)).toBeLessThan(ordenDe(manager.delete, 0));
    });

    it('con una reserva activa -> 409 sin borrar', async () => {
      manager.exists.mockResolvedValue(true);
      await expect(service.eliminar('u1')).rejects.toThrow(new ConflictException('Solo se borran unidades libres'));
      expect(manager.delete).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each(['DISPONIBLE', 'ARRENDADA'])('una casa en arriendo (%s) -> 409 sin borrar, porque unidades_arriendo quedaría mal', async (arriendo) => {
      manager.findOne.mockImplementation(async (entidad: unknown) => (entidad === ModeloCasa ? modelo : { id: 'u1', arriendo, modeloCasa: { id: 'm1' } }));
      await expect(service.eliminar('u1')).rejects.toThrow(new ConflictException('Solo se borran unidades libres'));
      expect(manager.delete).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('la última unidad del modelo -> 409 sin borrar', async () => {
      conModelo(1);
      await expect(service.eliminar('u1')).rejects.toThrow(new ConflictException('Un modelo necesita al menos una unidad. Para retirarlo, despublícalo.'));
      expect(manager.delete).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('una unidad inexistente -> 404', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.eliminar('u1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('listarDeProyecto', () => {
    const modeloDe = (id: string, nombreModelo: string, tipoVivienda: string) => ({ id, nombreModelo, tipoVivienda, activo: true });
    const roble = modeloDe('m1', 'Roble', 'CASA');
    const torre = modeloDe('m2', 'Torre', 'DEPARTAMENTO');

    beforeEach(() => {
      manager.findOne.mockResolvedValue({ id: 'p1', planoUrl: 'https://s3/plano.png' });
      manager.find.mockImplementation(async (entidad: unknown) => {
        if (entidad === Unidad) {
          return [
            { id: 'a', numero: '10', piso: null, modeloCasa: roble },
            { id: 'b', numero: '2', piso: null, modeloCasa: roble },
            { id: 'c', numero: '101', piso: 1, modeloCasa: torre },
            { id: 'd', numero: '201', piso: 2, modeloCasa: torre },
          ];
        }
        if (entidad === Reserva) return [{ estado: 'VENDIDA', unidad: { id: 'b' } }, { estado: 'RESERVADA', unidad: { id: 'c' } }];
        return [];
      });
    });

    it('trae el plano, calcula el estado desde las reservas activas y ordena', async () => {
      const { planoUrl, unidades } = await service.listarDeProyecto('p1');
      expect(planoUrl).toBe('https://s3/plano.png');
      // Pisos de arriba hacia abajo, y al final los que no tienen piso en orden natural.
      expect(unidades.map((u) => [u.numero, u.estado])).toEqual([['201', 'LIBRE'], ['101', 'RESERVADA'], ['2', 'VENDIDA'], ['10', 'LIBRE']]);
      expect(unidades[0].modelo).toEqual(torre);
      const reservas = manager.find.mock.calls.find(([entidad]) => entidad === Reserva)![1];
      expect(reservas.where.estado.value).toEqual(['RESERVADA', 'VENDIDA']);
    });

    it('un proyecto inexistente -> 404', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.listarDeProyecto('p1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('una casa en arriendo sale EN_ARRIENDO o ARRENDADA con su renta; las demás con renta null', async () => {
      manager.find.mockImplementation(async (entidad: unknown) => (entidad === Unidad ? [
        { id: 'a', numero: '1', piso: null, arriendo: 'DISPONIBLE', renta: 450000, modeloCasa: roble },
        { id: 'b', numero: '2', piso: null, arriendo: 'ARRENDADA', renta: 500000, modeloCasa: roble },
        { id: 'c', numero: '3', piso: null, arriendo: null, renta: null, modeloCasa: roble },
      ] : []));
      const { unidades } = await service.listarDeProyecto('p1');
      expect(unidades.map((u) => [u.numero, u.estado, u.renta])).toEqual([['1', 'EN_ARRIENDO', 450000], ['2', 'ARRENDADA', 500000], ['3', 'LIBRE', null]]);
    });

    it('listarDeModelo devuelve los mismos estados y la renta', async () => {
      manager.find.mockImplementation(async (entidad: unknown) => (entidad === Unidad ? [{ id: 'a', numero: '9', piso: null, arriendo: 'DISPONIBLE', renta: 450000, modeloCasa: roble }] : []));
      await expect(service.listarDeModelo('m1')).resolves.toMatchObject([{ numero: '9', estado: 'EN_ARRIENDO', renta: 450000 }]);
    });
  });

  describe('arriendo de una casa', () => {
    type CasaMock = { id: string; numero: string; piso: null; arriendo: string | null; renta: number | null; modeloCasa: { id: string; nombreModelo: string; tipoVivienda: string; activo: boolean } };
    let casa: CasaMock;
    const conCasa = (arriendo: string | null, renta: number | null) => { casa = { ...casa, arriendo, renta }; };

    beforeEach(() => {
      conModelo(10, 0, 0, 0);
      casa = { id: 'u1', numero: '9', piso: null, arriendo: null, renta: null, modeloCasa: { id: 'm1', nombreModelo: 'Roble', tipoVivienda: 'CASA', activo: true } };
      manager.findOne.mockImplementation(async (entidad: unknown) => (entidad === ModeloCasa ? modelo : casa));
      // Como la BD: lo que se actualiza lo ve la lectura siguiente de la misma transacción.
      manager.update.mockImplementation(async (entidad: unknown, _id: string, cambios: object) => {
        Object.assign(entidad === ModeloCasa ? modelo : casa, cambios);
      });
      manager.find.mockImplementation(async (entidad: unknown) => (entidad === Unidad ? [casa] : []));
    });

    const cambiosDe = (entidad: unknown) => manager.update.mock.calls.filter(([e]) => e === entidad).map(([, , cambios]) => cambios);
    const bloqueos = () => manager.findOne.mock.calls.filter(([, opciones]) => opciones?.lock);

    describe('fijarArriendo', () => {
      it('una casa libre pasa a DISPONIBLE con su renta, suma 1 a unidades_arriendo y recalcula el modelo', async () => {
        await expect(service.fijarArriendo('u1', 450000)).resolves.toMatchObject({ id: 'u1', numero: '9', estado: 'EN_ARRIENDO', renta: 450000, cambioRenta: false });
        expect(cambiosDe(Unidad)).toEqual([{ arriendo: 'DISPONIBLE', renta: 450000 }]);
        expect(cambiosDe(ModeloCasa)).toEqual([{ unidadesArriendo: 1 }, { estado: 'DISPONIBLE' }]);
        expect(manager.count).toHaveBeenCalledWith(Unidad, { where: { modeloCasa: { id: 'm1' }, arriendo: 'DISPONIBLE' } });
      });

      it('bloquea el modelo antes que la unidad y los dos sin relaciones eager', async () => {
        await service.fijarArriendo('u1', 450000);
        const [modeloBloqueado, unidadBloqueada] = bloqueos();
        expect(modeloBloqueado[0]).toBe(ModeloCasa);
        expect(unidadBloqueada[0]).toBe(Unidad);
        expect(modeloBloqueado[1]).toMatchObject({ lock: { mode: 'pessimistic_write' }, loadEagerRelations: false });
        expect(unidadBloqueada[1]).toMatchObject({ where: { id: 'u1' }, lock: { mode: 'pessimistic_write' }, loadEagerRelations: false });
        expect(ordenDe(manager.findOne, manager.findOne.mock.calls.indexOf(modeloBloqueado))).toBeLessThan(ordenDe(manager.findOne, manager.findOne.mock.calls.indexOf(unidadBloqueada)));
      });

      it('una casa que ya está en arriendo solo cambia la renta: sin contadores y sin tocar su estado', async () => {
        conCasa('ARRENDADA', 400000);
        conModelo(10, 0, 0, 1);
        await expect(service.fijarArriendo('u1', 520000)).resolves.toMatchObject({ estado: 'ARRENDADA', renta: 520000, cambioRenta: true });
        expect(cambiosDe(Unidad)).toEqual([{ renta: 520000 }]);
        expect(cambiosDe(ModeloCasa)).toEqual([]);
      });

      it('una casa reservada o vendida -> 409 sin guardar', async () => {
        manager.exists.mockResolvedValue(true);
        await expect(service.fijarArriendo('u1', 450000)).rejects.toThrow(new ConflictException('Esa casa está reservada o vendida'));
        expect(manager.update).not.toHaveBeenCalled();
        const [, opciones] = manager.exists.mock.calls[0];
        expect(opciones.where.estado.value).toEqual(['RESERVADA', 'VENDIDA']);
      });

      it('una unidad inexistente -> 404 sin guardar', async () => {
        manager.findOne.mockResolvedValue(null);
        await expect(service.fijarArriendo('u1', 450000)).rejects.toBeInstanceOf(NotFoundException);
        expect(manager.update).not.toHaveBeenCalled();
      });
    });

    describe('sacarDelArriendo', () => {
      it.each(['DISPONIBLE', 'ARRENDADA'])('una casa %s vuelve a LIBRE, resta 1 a unidades_arriendo y recalcula el modelo', async (arriendo) => {
        conCasa(arriendo, 450000);
        conModelo(10, 0, 0, 1);
        await expect(service.sacarDelArriendo('u1')).resolves.toMatchObject({ numero: '9', estado: 'LIBRE', renta: null });
        expect(cambiosDe(Unidad)).toEqual([{ arriendo: null, renta: null }]);
        expect(cambiosDe(ModeloCasa)).toEqual([{ unidadesArriendo: 0 }, { estado: 'DISPONIBLE' }]);
        expect(bloqueos().map(([entidad]) => entidad)).toEqual([ModeloCasa, Unidad]);
      });

      it('una casa que no está en arriendo -> 409 sin guardar', async () => {
        await expect(service.sacarDelArriendo('u1')).rejects.toThrow(new ConflictException('Esa casa no está en arriendo'));
        expect(manager.update).not.toHaveBeenCalled();
      });
    });

    describe('cambiarEstadoArriendo', () => {
      it('de DISPONIBLE a ARRENDADA: guarda el estado, no mueve contadores y recalcula el modelo', async () => {
        conCasa('DISPONIBLE', 450000);
        conModelo(10, 0, 9, 1);
        manager.count.mockResolvedValue(0);
        await expect(service.cambiarEstadoArriendo('u1', 'ARRENDADA')).resolves.toMatchObject({ estado: 'ARRENDADA', renta: 450000 });
        expect(cambiosDe(Unidad)).toEqual([{ arriendo: 'ARRENDADA' }]);
        // Sin casas disponibles para arrendar y todo vendido o arrendado, el modelo pasa a VENDIDO.
        expect(cambiosDe(ModeloCasa)).toEqual([{ estado: 'VENDIDO' }]);
        expect(bloqueos().map(([entidad]) => entidad)).toEqual([ModeloCasa, Unidad]);
      });

      it('de ARRENDADA a DISPONIBLE', async () => {
        conCasa('ARRENDADA', 450000);
        conModelo(10, 0, 9, 1);
        manager.count.mockResolvedValue(1);
        await expect(service.cambiarEstadoArriendo('u1', 'DISPONIBLE')).resolves.toMatchObject({ estado: 'EN_ARRIENDO' });
        expect(cambiosDe(Unidad)).toEqual([{ arriendo: 'DISPONIBLE' }]);
        expect(cambiosDe(ModeloCasa)).toEqual([{ estado: 'DISPONIBLE' }]);
      });

      it.each([['ARRENDADA', 'La casa ya está arrendada'], ['DISPONIBLE', 'La casa ya está disponible']] as const)('si ya está %s -> 409 "%s" sin guardar', async (estado, mensaje) => {
        conCasa(estado, 450000);
        await expect(service.cambiarEstadoArriendo('u1', estado)).rejects.toThrow(new ConflictException(mensaje));
        expect(manager.update).not.toHaveBeenCalled();
      });

      it('una casa que no está en arriendo -> 409 sin guardar', async () => {
        await expect(service.cambiarEstadoArriendo('u1', 'ARRENDADA')).rejects.toThrow(new ConflictException('Esa casa no está en arriendo'));
        expect(manager.update).not.toHaveBeenCalled();
      });

      it('una unidad inexistente -> 404', async () => {
        manager.findOne.mockResolvedValue(null);
        await expect(service.cambiarEstadoArriendo('u1', 'ARRENDADA')).rejects.toBeInstanceOf(NotFoundException);
      });
    });
  });

  describe('arriendosDisponibles', () => {
    it('pide solo las casas DISPONIBLE de esos modelos, en una sola consulta', async () => {
      manager.find.mockResolvedValue([]);
      await service.arriendosDisponibles(['m1', 'm2']);
      expect(manager.find).toHaveBeenCalledTimes(1);
      const { where } = manager.find.mock.calls[0][1];
      expect(where.arriendo).toBe('DISPONIBLE');
      expect(where.modeloCasa.id.value).toEqual(['m1', 'm2']);
    });

    it('agrupa por modelo en orden natural y solo con id, número y renta', async () => {
      manager.find.mockResolvedValue([
        { id: 'a', numero: '10', renta: 500000, arriendo: 'DISPONIBLE', modeloCasa: { id: 'm1' } },
        { id: 'b', numero: '9', renta: 450000, arriendo: 'DISPONIBLE', modeloCasa: { id: 'm1' } },
        { id: 'c', numero: '3', renta: 300000, arriendo: 'DISPONIBLE', modeloCasa: { id: 'm2' } },
      ]);
      const mapa = await service.arriendosDisponibles(['m1', 'm2', 'm3']);
      expect(mapa.get('m1')).toEqual([{ id: 'b', numero: '9', renta: 450000 }, { id: 'a', numero: '10', renta: 500000 }]);
      expect(mapa.get('m2')).toEqual([{ id: 'c', numero: '3', renta: 300000 }]);
      expect(mapa.get('m3')).toEqual([]);
    });

    it('sin modelos no consulta', async () => {
      await expect(service.arriendosDisponibles([])).resolves.toEqual(new Map());
      expect(manager.find).not.toHaveBeenCalled();
    });
  });

  describe('moverDeProyecto', () => {
    beforeEach(() => {
      manager.find.mockImplementation(async (entidad: unknown, opciones: { where: { modeloCasa?: unknown } }) => {
        if (entidad !== Unidad) return [];
        return opciones.where.modeloCasa ? [{ id: 'u1', numero: '3' }, { id: 'u2', numero: '4' }] : numerosDelProyecto.map((numero) => ({ numero }));
      });
      numerosDelProyecto = ['1'];
    });

    it('mueve todas las unidades del modelo al proyecto nuevo', async () => {
      await service.moverDeProyecto(manager as never, 'm1', 'p2');
      expect(manager.update).toHaveBeenCalledWith(Unidad, { id: expect.anything() }, { proyecto: { id: 'p2' } });
    });

    it('con una unidad ocupada -> 409 sin mover', async () => {
      manager.exists.mockResolvedValue(true);
      await expect(service.moverDeProyecto(manager as never, 'm1', 'p2'))
        .rejects.toThrow(new ConflictException('El modelo tiene unidades reservadas o vendidas y no se puede cambiar de proyecto'));
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('un número que ya existe en el proyecto nuevo -> 409 que lo nombra', async () => {
      numerosDelProyecto = ['1', '4'];
      await expect(service.moverDeProyecto(manager as never, 'm1', 'p2')).rejects.toThrow(new ConflictException('El número 4 ya existe en el proyecto nuevo'));
      expect(manager.update).not.toHaveBeenCalled();
    });
  });
});
