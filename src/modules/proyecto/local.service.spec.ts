import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Not, Repository } from 'typeorm';
import { LocalService } from './local.service';
import { Local } from './entities/local.entity';
import { Proyecto } from './entities/proyecto.entity';
import { Moneda } from '../modeloCasa/modelo-casa.enum';
import { Solicitud } from '../solicitud/entities/solicitud.entity';
import { EstadoLocal } from './proyecto.enum';

describe('LocalService', () => {
  let localRepo: { find: jest.Mock; findOne: jest.Mock; create: jest.Mock; save: jest.Mock; delete: jest.Mock; update: jest.Mock; manager: { exists: jest.Mock } };
  let proyectoRepo: { findOne: jest.Mock; exists: jest.Mock };
  let service: LocalService;
  const dto = { numero: '2A', superficie: 45.5, renta: 18, moneda: Moneda.UF };

  beforeEach(() => {
    localRepo = {
      find: jest.fn(async () => []), findOne: jest.fn(async () => null), create: jest.fn((x) => x),
      save: jest.fn(async (x) => ({ id: 'l1', estado: 'DISPONIBLE', ...x })), delete: jest.fn(async () => ({ affected: 1 })), update: jest.fn(async () => ({ affected: 1 })),
      manager: { exists: jest.fn(async () => false) },
    };
    proyectoRepo = { findOne: jest.fn(), exists: jest.fn() };
    service = new LocalService(localRepo as unknown as Repository<Local>, proyectoRepo as unknown as Repository<Proyecto>);
  });

  describe('crear', () => {
    it('en un strip center guarda el local con su proyecto', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1', esStripCenter: true });
      await expect(service.crear('p1', dto)).resolves.toMatchObject({ ...dto, estado: 'DISPONIBLE', proyecto: { id: 'p1' } });
    });

    it('en un proyecto de viviendas -> 400 sin guardar; proyecto inexistente -> 404', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1', esStripCenter: false });
      await expect(service.crear('p1', dto)).rejects.toBeInstanceOf(BadRequestException);
      proyectoRepo.findOne.mockResolvedValue(null);
      await expect(service.crear('p1', dto)).rejects.toBeInstanceOf(NotFoundException);
      expect(localRepo.save).not.toHaveBeenCalled();
    });

    it('número repetido en el mismo strip center (sin distinguir mayúsculas) -> 409 sin guardar', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1', esStripCenter: true });
      localRepo.findOne.mockResolvedValue({ id: 'otro', numero: '2a' });
      await expect(service.crear('p1', dto)).rejects.toThrow('Ya existe el local «2A»');
      expect(localRepo.save).not.toHaveBeenCalled();
      const { where } = localRepo.findOne.mock.calls[0][0];
      expect(where.proyecto).toEqual({ id: 'p1' });
    });
  });

  describe('actualizar', () => {
    const local = () => ({ id: 'l1', numero: '1', superficie: 40, renta: 15, moneda: 'UF', estado: 'DISPONIBLE', proyecto: { id: 'p1' } });

    it('cambia solo lo enviado; el mismo número no consulta duplicados', async () => {
      localRepo.findOne.mockResolvedValueOnce(local());
      await expect(service.actualizar('l1', { numero: '1', renta: 20 })).resolves.toMatchObject({ numero: '1', renta: 20, superficie: 40 });
      expect(localRepo.findOne).toHaveBeenCalledTimes(1);
    });

    it('al número de otro local -> 409; 404 si no existe', async () => {
      localRepo.findOne.mockResolvedValueOnce(local()).mockResolvedValueOnce({ id: 'l2', numero: '3' });
      await expect(service.actualizar('l1', { numero: '3' })).rejects.toBeInstanceOf(ConflictException);
      localRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.actualizar('l1', { renta: 20 })).rejects.toBeInstanceOf(NotFoundException);
      expect(localRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('eliminar', () => {
    it('con solicitudes -> 409 sin borrar', async () => {
      localRepo.manager.exists.mockResolvedValue(true);
      await expect(service.eliminar('l1')).rejects.toBeInstanceOf(ConflictException);
      expect(localRepo.delete).not.toHaveBeenCalled();
      // Por la relación Solicitud.local, no con SQL directo.
      expect(localRepo.manager.exists).toHaveBeenCalledWith(Solicitud, { where: { local: { id: 'l1' } } });
    });

    it('sin solicitudes lo borra; si no existe -> 404', async () => {
      await service.eliminar('l1');
      expect(localRepo.delete).toHaveBeenCalledWith({ id: 'l1' });
      localRepo.delete.mockResolvedValue({ affected: 0 });
      await expect(service.eliminar('l1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('cambiarEstado', () => {
    const local = { id: 'l1', numero: '3', estado: 'DISPONIBLE', proyecto: { nombre: 'Strip Norte' } };

    it('disponible -> arrendado y de vuelta, solo si el estado era otro (un doble clic no escribe dos veces)', async () => {
      localRepo.findOne.mockResolvedValue(local);
      await expect(service.cambiarEstado('l1', EstadoLocal.ARRENDADO)).resolves.toMatchObject({ numero: '3', estado: 'ARRENDADO', proyecto: { nombre: 'Strip Norte' } });
      expect(localRepo.update).toHaveBeenCalledWith({ id: 'l1', estado: Not(EstadoLocal.ARRENDADO) }, { estado: EstadoLocal.ARRENDADO });
      await expect(service.cambiarEstado('l1', EstadoLocal.DISPONIBLE)).resolves.toMatchObject({ estado: 'DISPONIBLE' });
      expect(localRepo.update).toHaveBeenLastCalledWith({ id: 'l1', estado: Not(EstadoLocal.DISPONIBLE) }, { estado: EstadoLocal.DISPONIBLE });
    });

    it('pedir el estado que ya tiene -> 409 con el estado en el mensaje', async () => {
      localRepo.findOne.mockResolvedValue(local);
      localRepo.update.mockResolvedValue({ affected: 0 });
      await expect(service.cambiarEstado('l1', EstadoLocal.ARRENDADO)).rejects.toThrow(new ConflictException('El local ya está arrendado'));
      await expect(service.cambiarEstado('l1', EstadoLocal.DISPONIBLE)).rejects.toThrow(new ConflictException('El local ya está disponible'));
    });

    it('404 si no existe, sin escribir', async () => {
      await expect(service.cambiarEstado('l1', EstadoLocal.ARRENDADO)).rejects.toBeInstanceOf(NotFoundException);
      expect(localRepo.update).not.toHaveBeenCalled();
    });
  });

  describe('listados', () => {
    const numeros = ['10', '2', '1', '2B'].map((numero) => ({ numero, proyecto: { nombre: 'Strip' } }));

    it('público: solo strip centers publicados, en orden natural', async () => {
      proyectoRepo.exists.mockResolvedValue(true);
      localRepo.find.mockResolvedValue(numeros);
      const locales = await service.listarPublicos('p1');
      expect(locales.map((l) => l.numero)).toEqual(['1', '2', '2B', '10']);
      expect(proyectoRepo.exists.mock.calls[0][0].where).toEqual({ id: 'p1', activo: true, esStripCenter: true });
    });

    it('público: proyecto de viviendas o despublicado -> 404 sin buscar locales', async () => {
      proyectoRepo.exists.mockResolvedValue(false);
      await expect(service.listarPublicos('p1')).rejects.toBeInstanceOf(NotFoundException);
      expect(localRepo.find).not.toHaveBeenCalled();
    });

    it('panel: con o sin filtro de proyecto, incluye el proyecto y ordena por strip center y número', async () => {
      localRepo.find.mockResolvedValue([...numeros, { numero: '1', proyecto: { nombre: 'Alameda' } }]);
      const locales = await service.listar();
      expect(locales.map((l) => `${l.proyecto.nombre} ${l.numero}`)).toEqual(['Alameda 1', 'Strip 1', 'Strip 2', 'Strip 2B', 'Strip 10']);
      expect(localRepo.find.mock.calls[0][0]).toMatchObject({ where: {}, relations: { proyecto: true } });
      await service.listar('p1');
      expect(localRepo.find.mock.calls[1][0].where).toEqual({ proyecto: { id: 'p1' } });
    });
  });
});
