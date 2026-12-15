import { BadRequestException, ConflictException, Logger, NotFoundException, ValidationPipe } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { UnidadService } from '../unidad/unidad.service';
import { ModeloCasaService } from './modelo-casa.service';
import { ModeloCasa } from './entities/modeloCasa.entity';
import { Proyecto } from '../proyecto/entities/proyecto.entity';
import { Caracteristica } from '../caracteristicas/entities/caracteristica.entity';
import { GaleriaModeloCasa } from './entities/galeriaModeloCasa.entity';
import { CrearModeloCasaDto } from './dto/CrearModeloCasa.dto';
import { ActualizarModeloCasaDto } from './dto/actualizarModeloCasa.dto';
import { EstadoModelo, Moneda, TipoOperacion, TipoVivienda } from './modelo-casa.enum';
import { ConfigService } from '@nestjs/config';
import { S3Service } from '../s3/s3.service';
import { NormativaProyecto } from '../proyecto/entities/normativaProyecto.entity';

// S3Service real con un bucket de prueba: las URLs nuevas tienen que ser de ese bucket y de su carpeta.
const s3 = new S3Service(new ConfigService({ AWS_S3_BUCKET: 'bucket-test', AWS_REGION: 'us-east-1' }));
const BUCKET = 'https://bucket-test.s3.us-east-1.amazonaws.com/';
const IMG = `${BUCKET}modelosImagenes/0b7c2c64-7a8e-4f0f-9a43-2f1d6f1e9b10.jpg`;
const PLANO = `${BUCKET}modelosImagenes/1c8d3d75-8b9f-4a1a-8b54-3a2e7a2fac21.png`;
const FOTO = `${BUCKET}modelosImagenes/2d9e4e86-9ca0-4b2b-9c65-4b3f8b3abd32.webp`;
const M3D = `${BUCKET}modelos3D/3eaf5f97-adb1-4c3c-8d76-5c4a9c4bce43.glb`;

const mockRepo = () => ({
  findOne: jest.fn(),
  findBy: jest.fn(),
  find: jest.fn(),
  count: jest.fn(),
  save: jest.fn(async (x) => ({ ...x, id: x.id ?? 'nuevo-id' })),
  remove: jest.fn(),
  update: jest.fn(),
});

describe('ModeloCasaService', () => {
  let modeloRepo: ReturnType<typeof mockRepo>;
  let proyectoRepo: ReturnType<typeof mockRepo>;
  let caracRepo: ReturnType<typeof mockRepo>;
  let galeriaRepo: ReturnType<typeof mockRepo>;
  let normativaRepo: ReturnType<typeof mockRepo>;
  let service: ModeloCasaService;

  const dto = (): CrearModeloCasaDto => ({
    id_proyecto: '11111111-1111-4111-8111-111111111111',
    nombreModelo: 'Casa A',
    tipoOperacion: TipoOperacion.VENTA,
    dormitorios: 3,
    banos: 2,
    estacionamiento: 1,
    mascotas: true,
    superficieConstruida: 90.5,
    superficieTerreno: 200,
    precio: 3500,
    moneda: Moneda.UF,
    modelo3dUrl: M3D,
    imgPrincipal: IMG,
    caracteristicasID: [],
  });

  let bloqueo: { findOne: jest.Mock; save: jest.Mock; find: jest.Mock; insert: jest.Mock; update: jest.Mock; exists: jest.Mock; count: jest.Mock };
  // Fila del modelo nuevo en la BD: la lee recalcularModelo y la actualizan los update, igual que en una transacción real.
  let filaNueva: Record<string, unknown>;
  let unidadService: UnidadService;

  beforeEach(() => {
    modeloRepo = mockRepo();
    filaNueva = { id: 'nuevo-id', unidades: 0, unidadesReservadas: 0, unidadesVendidas: 0, unidadesArriendo: 0 };
    bloqueo = {
      findOne: jest.fn(async (_entidad: unknown, opciones?: { lock?: unknown }) => (opciones?.lock ? modeloRepo.findOne.mock.results.at(-1)?.value : filaNueva)),
      save: jest.fn((_entidad: unknown, x: object) => modeloRepo.save(x)),
      // Para el UnidadService real: no hay unidades en el proyecto y las altas y el total se anotan.
      find: jest.fn(async () => []),
      insert: jest.fn(),
      update: jest.fn(async (_entidad: unknown, _id: string, cambios: object) => { Object.assign(filaNueva, cambios); }),
      exists: jest.fn(async () => false),
      count: jest.fn(async () => 0),
    };
    unidadService = new UnidadService({} as DataSource);
    jest.spyOn(unidadService, 'arriendosDisponibles').mockResolvedValue(new Map());
    Object.assign(modeloRepo, { manager: { transaction: jest.fn((cb: (m: typeof bloqueo) => unknown) => cb(bloqueo)) } });
    proyectoRepo = mockRepo();
    caracRepo = mockRepo();
    galeriaRepo = mockRepo();
    normativaRepo = mockRepo();
    service = new ModeloCasaService(
      modeloRepo as unknown as Repository<ModeloCasa>,
      proyectoRepo as unknown as Repository<Proyecto>,
      caracRepo as unknown as Repository<Caracteristica>,
      galeriaRepo as unknown as Repository<GaleriaModeloCasa>,
      normativaRepo as unknown as Repository<NormativaProyecto>,
      s3,
      unidadService,
      new Logger(),
    );
  });

  describe('archivos (URLs de S3)', () => {
    it.each([
      ['imagen de otro dominio', { imgPrincipal: 'https://evil.cl/a.jpg' }],
      ['plano en la carpeta de perfiles', { planoUrl: `${BUCKET}perfiles/0b7c2c64-7a8e-4f0f-9a43-2f1d6f1e9b10.png` }],
      ['3D en la carpeta de imágenes', { modelo3dUrl: IMG }],
    ])('crear con %s -> 400 y no guarda', async (_caso, cambio) => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      await expect(service.crearModeloCasa({ ...dto(), ...cambio })).rejects.toBeInstanceOf(BadRequestException);
      expect(modeloRepo.save).not.toHaveBeenCalled();
    });

    it('editar reenviando las URLs guardadas con formato antiguo se acepta; una URL nueva externa no', async () => {
      const antigua = `${BUCKET}models/0b7c2c64-7a8e-4f0f-9a43-2f1d6f1e9b10.jpg`;
      const existente = { id: 'm1', proyecto: { id: 'p1' }, nombreModelo: 'Casa A', tipoVivienda: 'CASA', superficieTerreno: 200, caracteristicas: [],
        imgPrincipal: antigua, planoUrl: antigua, modelo3dUrl: null };
      modeloRepo.findOne.mockResolvedValue(existente);
      await expect(service.actualizarModeloCasa('m1', { imgPrincipal: antigua, planoUrl: antigua, modelo3dUrl: null, precio: 4000 }))
        .resolves.toMatchObject({ precio: 4000 });

      modeloRepo.findOne.mockResolvedValue(existente);
      await expect(service.actualizarModeloCasa('m1', { imgPrincipal: 'https://evil.cl/a.jpg' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('agregar foto de otro dominio -> 400 sin consultar la BD', async () => {
      await expect(service.agregarFoto('m1', { urlImagen: 'https://evil.cl/a.jpg' })).rejects.toBeInstanceOf(BadRequestException);
      expect(modeloRepo.findOne).not.toHaveBeenCalled();
    });
  });

  describe('crearModeloCasa', () => {
    it('mapea el DTO a la entidad (estacionamiento -> estacionamientos, campos opcionales por defecto)', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      modeloRepo.findOne.mockResolvedValue(null);

      const creado = await service.crearModeloCasa(dto());

      expect(creado.estacionamientos).toBe(1);
      expect(creado).toMatchObject({ tipoVivienda: 'CASA', gastosComunes: null, planoUrl: null, subsidios: [], bono: null });
      expect(creado.proyecto).toEqual({ id: 'p1' });
      expect(creado.caracteristicas).toEqual([]);
    });

    it('404 si el proyecto no existe', async () => {
      proyectoRepo.findOne.mockResolvedValue(null);
      await expect(service.crearModeloCasa(dto())).rejects.toBeInstanceOf(NotFoundException);
    });

    it('400 en un strip center (solo tiene locales), sin guardar', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1', esStripCenter: true });
      await expect(service.crearModeloCasa(dto())).rejects.toThrow('Un strip center solo tiene locales');
      expect(modeloRepo.save).not.toHaveBeenCalled();
    });

    it('400 si alguna caracteristica no existe (ignora ids repetidos)', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      caracRepo.findBy.mockResolvedValue([{ id: 1, nombre: 'Piscina' }]);
      await expect(
        service.crearModeloCasa({ ...dto(), caracteristicasID: [1, 1, 2] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('asocia las caracteristicas cuando todas existen', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      modeloRepo.findOne.mockResolvedValue(null);
      caracRepo.findBy.mockResolvedValue([{ id: 1 }, { id: 2 }]);

      const creado = await service.crearModeloCasa({ ...dto(), caracteristicasID: [1, 2, 2] });
      expect(creado.caracteristicas).toHaveLength(2);
    });

    it('409 si ya existe un modelo con el mismo nombre', async () => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      modeloRepo.findOne.mockResolvedValue({ id: 'otro' });
      await expect(service.crearModeloCasa(dto())).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('crear sin modelo 3D lo guarda como null', async () => {
    proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
    modeloRepo.findOne.mockResolvedValue(null);
    const creado = await service.crearModeloCasa({ ...dto(), modelo3dUrl: undefined });
    expect(creado.modelo3dUrl).toBeNull();
  });

  describe('crear: unidades individuales', () => {
    beforeEach(() => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      modeloRepo.findOne.mockResolvedValue(null);
    });

    const insertadas = () => bloqueo.insert.mock.calls.flatMap(([, filas]) => filas as { numero: string; piso: number | null }[]);

    it('por defecto 1 unidad, DISPONIBLE y publicado; acepta unidades y borrador', async () => {
      expect(await service.crearModeloCasa(dto())).toMatchObject({ unidades: 1, estado: 'DISPONIBLE', activo: true });
      expect(insertadas()).toEqual([{ modeloCasa: { id: 'nuevo-id' }, proyecto: { id: 'p1' }, numero: '1', piso: null }]);

      const borrador = await service.crearModeloCasa({ ...dto(), unidades: 25, activo: false });
      expect(borrador).toMatchObject({ unidades: 25, estado: 'DISPONIBLE', activo: false });
    });

    it('una casa con unidades: 3 guarda el modelo y crea 3 unidades en la misma transacción', async () => {
      const creado = await service.crearModeloCasa({ ...dto(), unidades: 3 });

      // El modelo y las unidades se escriben con el mismo gestor de la transacción.
      expect(bloqueo.save).toHaveBeenCalledTimes(1);
      expect(modeloRepo.save).toHaveBeenCalledTimes(1);
      expect(modeloRepo.save.mock.calls[0][0]).toMatchObject({ unidades: 0, proyecto: { id: 'p1' } });
      expect(insertadas().map((u) => u.numero)).toEqual(['1', '2', '3']);
      expect(bloqueo.update).toHaveBeenCalledWith(ModeloCasa, 'nuevo-id', { unidades: 3 });
      expect(bloqueo.update).toHaveBeenCalledWith(ModeloCasa, 'nuevo-id', { estado: 'DISPONIBLE' });
      expect(creado).toMatchObject({ id: 'nuevo-id', unidades: 3, estado: 'DISPONIBLE' });
    });

    it('un departamento de los pisos 1 a 10 con terminación "01" deja unidades = 10', async () => {
      const creado = await service.crearModeloCasa({
        ...dto(), tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: undefined, pisoDesde: 1, pisoHasta: 10, terminacion: '01',
      });

      expect(insertadas().map((u) => [u.numero, u.piso])).toEqual([
        ['101', 1], ['201', 2], ['301', 3], ['401', 4], ['501', 5], ['601', 6], ['701', 7], ['801', 8], ['901', 9], ['1001', 10],
      ]);
      expect(creado.unidades).toBe(10);
    });

    it.each([
      ['un departamento sin rango', { tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: undefined }],
      ['un departamento solo con cantidad', { tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: undefined, unidades: 4 }],
      ['un departamento con rango incompleto', { tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: undefined, pisoDesde: 1, pisoHasta: 3 }],
      ['un departamento con rango al revés', { tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: undefined, pisoDesde: 5, pisoHasta: 2, terminacion: '01' }],
      ['un departamento con cantidad y rango', { tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: undefined, unidades: 4, pisoDesde: 1, pisoHasta: 3, terminacion: '01' }],
      ['una casa con rango de pisos', { pisoDesde: 1, pisoHasta: 3, terminacion: '01' }],
    ])('400 y sin guardar nada con %s', async (_caso, cambio) => {
      await expect(service.crearModeloCasa({ ...dto(), ...cambio })).rejects.toBeInstanceOf(BadRequestException);
      expect(modeloRepo.save).not.toHaveBeenCalled();
      expect(bloqueo.insert).not.toHaveBeenCalled();
    });

    it('null en los campos del rango cuenta como ausente', async () => {
      const creado = await service.crearModeloCasa({
        ...dto(), unidades: 2, pisoDesde: null, pisoHasta: null, terminacion: null,
      } as unknown as CrearModeloCasaDto);
      expect(creado.unidades).toBe(2);
    });
  });

  describe('normativa: máximo construido (confirmarExceso)', () => {
    // Terreno 200 m² con coeficiente 0,45 -> máximo 90 m²; el dto base construye 90,5 m² (excede 0,5).
    const conCoeficiente = (coefConstructibilidad: number | null) => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      normativaRepo.findOne.mockResolvedValue(coefConstructibilidad === null ? null : { coefConstructibilidad });
    };

    it('crear: 409 con exceso y máximo redondeados, sin guardar', async () => {
      conCoeficiente(0.45);
      const error = await service.crearModeloCasa(dto()).catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({ exceso: 0.5, maximoConstruido: 90 });
      expect(modeloRepo.save).not.toHaveBeenCalled();
    });

    it('crear con confirmarExceso guarda, y el campo no llega a la entidad', async () => {
      conCoeficiente(0.45);
      await service.crearModeloCasa({ ...dto(), confirmarExceso: true });
      expect(modeloRepo.save.mock.calls[0][0]).not.toHaveProperty('confirmarExceso');
    });

    it('no bloquea si no excede, si no hay normativa o si el coeficiente falta o es 0', async () => {
      for (const coef of [0.5, null, 0]) {
        modeloRepo.save.mockClear();
        conCoeficiente(coef);
        await service.crearModeloCasa(dto());
        expect(modeloRepo.save).toHaveBeenCalledTimes(1);
      }
    });

    it('no bloquea un departamento ni una casa sin terreno válido', async () => {
      conCoeficiente(0.01);
      await service.crearModeloCasa({ ...dto(), tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: null, pisoDesde: 1, pisoHasta: 2, terminacion: '01' });
      expect(modeloRepo.save).toHaveBeenCalledTimes(1);
    });

    it('evita errores de punto flotante: 0,1 × 3 = 0,3 no excede 0,3 m²', async () => {
      conCoeficiente(0.1);
      await service.crearModeloCasa({ ...dto(), superficieTerreno: 3, superficieConstruida: 0.3 });
      expect(modeloRepo.save).toHaveBeenCalledTimes(1);
    });

    it('editar: 409 sin confirmar; al cambiar de proyecto se evalúa con la normativa del proyecto nuevo', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1', proyecto: { id: 'p0' }, tipoVivienda: TipoVivienda.CASA, superficieConstruida: 90.5, superficieTerreno: 200, unidades: 1, unidadesReservadas: 0, unidadesVendidas: 0, imgPrincipal: IMG });
      proyectoRepo.findOne.mockResolvedValue({ id: 'p2' });
      normativaRepo.findOne.mockResolvedValue({ coefConstructibilidad: 0.45 });

      await expect(service.actualizarModeloCasa('m1', { id_proyecto: '22222222-2222-4222-8222-222222222222' })).rejects.toBeInstanceOf(ConflictException);
      expect(normativaRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { proyecto: { id: 'p2' } } }));

      await service.actualizarModeloCasa('m1', { id_proyecto: '22222222-2222-4222-8222-222222222222', confirmarExceso: true });
      expect(modeloRepo.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('tipo de vivienda y datos comerciales', () => {
    beforeEach(() => {
      proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
      modeloRepo.findOne.mockResolvedValue(null);
    });

    it('un departamento se crea sin terreno', async () => {
      const creado = await service.crearModeloCasa({ ...dto(), tipoVivienda: TipoVivienda.DEPARTAMENTO, superficieTerreno: undefined, gastosComunes: 85000, pisoDesde: 1, pisoHasta: 2, terminacion: '01' });
      expect(creado).toMatchObject({ tipoVivienda: 'DEPARTAMENTO', superficieTerreno: null, gastosComunes: 85000 });
    });

    it('400 si una casa no trae terreno', async () => {
      await expect(service.crearModeloCasa({ ...dto(), superficieTerreno: undefined })).rejects.toBeInstanceOf(BadRequestException);
      expect(modeloRepo.save).not.toHaveBeenCalled();
    });

    it('una casa en condominio puede tener gastos comunes', async () => {
      expect((await service.crearModeloCasa({ ...dto(), gastosComunes: 40000 })).gastosComunes).toBe(40000);
    });

    it('guarda plano, subsidios y bono (bono vacío o con espacios -> null)', async () => {
      const creado = await service.crearModeloCasa({ ...dto(), planoUrl: PLANO, subsidios: ['DS19'], bono: '  Bono pie 10%  ' });
      expect(creado).toMatchObject({ planoUrl: PLANO, subsidios: ['DS19'], bono: 'Bono pie 10%' });
      expect((await service.crearModeloCasa({ ...dto(), bono: '   ' })).bono).toBeNull();
    });

    it('editar: pasar un departamento sin terreno a casa -> 400; con terreno -> ok', async () => {
      const depto = () => ({ id: 'm1', nombreModelo: 'D', tipoVivienda: 'DEPARTAMENTO', superficieTerreno: null, caracteristicas: [], proyecto: { id: 'p1' } });
      modeloRepo.findOne.mockResolvedValue(depto());
      await expect(service.actualizarModeloCasa('m1', { tipoVivienda: TipoVivienda.CASA })).rejects.toBeInstanceOf(BadRequestException);

      modeloRepo.findOne.mockResolvedValue(depto());
      const r = await service.actualizarModeloCasa('m1', { tipoVivienda: TipoVivienda.CASA, superficieTerreno: 150 });
      expect(r).toMatchObject({ tipoVivienda: 'CASA', superficieTerreno: 150 });
    });

    it('beneficios: se guardan en venta y quedan en null en arriendo', async () => {
      const beneficios = { descuentoPct: 5, pieCuotas: 36, prestamoPiePct: 20 };
      expect(await service.crearModeloCasa({ ...dto(), ...beneficios })).toMatchObject(beneficios);
      const arriendo = await service.crearModeloCasa({ ...dto(), ...beneficios, tipoOperacion: TipoOperacion.ARRIENDO });
      expect(arriendo).toMatchObject({ descuentoPct: null, pieCuotas: null, prestamoPiePct: null });
      expect((await service.crearModeloCasa(dto())).descuentoPct).toBeNull();
    });

    it('editar: pasar un modelo con beneficios a arriendo los borra', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1', nombreModelo: 'C', tipoOperacion: 'VENTA', tipoVivienda: 'CASA', superficieTerreno: 200,
        caracteristicas: [], proyecto: { id: 'p1' }, descuentoPct: 5, pieCuotas: 36, prestamoPiePct: 20 });
      const r = await service.actualizarModeloCasa('m1', { tipoOperacion: TipoOperacion.ARRIENDO });
      expect(r).toMatchObject({ descuentoPct: null, pieCuotas: null, prestamoPiePct: null });
    });

    it('editar: quitar el terreno a una casa -> 400', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1', nombreModelo: 'C', tipoVivienda: 'CASA', superficieTerreno: 200, caracteristicas: [] });
      await expect(service.actualizarModeloCasa('m1', { superficieTerreno: null })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('actualizarModeloCasa', () => {
    const existente = () => ({ id: 'm1', nombreModelo: 'Casa A', estacionamientos: 1, caracteristicas: [], proyecto: { id: 'p1' } });

    it('busca sin filtrar por publicado (un borrador se puede editar y publicar)', async () => {
      modeloRepo.findOne.mockResolvedValue({ ...existente(), activo: false });
      const r = await service.actualizarModeloCasa('m1', { activo: true });
      expect(modeloRepo.findOne.mock.calls[0][0].where).toEqual({ id: 'm1' });
      expect(r).toMatchObject({ activo: true });
    });

    describe('unidades', () => {
      it('una reserva confirmada durante la edición no se pisa: usa los contadores y el estado de la fila bloqueada', async () => {
        modeloRepo.findOne.mockResolvedValue({ ...existente(), unidades: 3, unidadesReservadas: 0, unidadesVendidas: 0, estado: 'DISPONIBLE' });
        bloqueo.findOne.mockResolvedValue({ id: 'm1', unidades: 3, unidadesReservadas: 3, unidadesVendidas: 0, unidadesArriendo: 0, estado: 'RESERVADO' });

        const r = await service.actualizarModeloCasa('m1', { precio: 4000 });

        expect(bloqueo.findOne).toHaveBeenCalledWith(ModeloCasa, expect.objectContaining({
          where: { id: 'm1' }, lock: { mode: 'pessimistic_write' }, loadEagerRelations: false,
        }));
        expect(r).toMatchObject({ precio: 4000, unidadesReservadas: 3, estado: 'RESERVADO' });
      });

      it('unas unidades agregadas durante la edición no se pisan: usa el total de la fila bloqueada', async () => {
        modeloRepo.findOne.mockResolvedValue({ ...existente(), unidades: 3, unidadesReservadas: 3, unidadesVendidas: 0, estado: 'RESERVADO' });
        bloqueo.findOne.mockResolvedValue({ id: 'm1', unidades: 5, unidadesReservadas: 3, unidadesVendidas: 0, unidadesArriendo: 0, estado: 'DISPONIBLE' });

        const r = await service.actualizarModeloCasa('m1', { precio: 4000 });

        expect(r).toMatchObject({ unidades: 5, estado: 'DISPONIBLE' });
      });

      it('las casas en arriendo y el estado se toman de la fila bloqueada, sin recalcular con datos viejos', async () => {
        modeloRepo.findOne.mockResolvedValue({ ...existente(), unidades: 3, unidadesReservadas: 0, unidadesVendidas: 3, unidadesArriendo: 0, estado: 'VENDIDO' });
        // Mientras se editaba, una casa devuelta quedó disponible para arrendar: el estado vigente es DISPONIBLE.
        bloqueo.findOne.mockResolvedValue({ id: 'm1', unidades: 3, unidadesReservadas: 0, unidadesVendidas: 2, unidadesArriendo: 1, estado: 'DISPONIBLE' });

        const r = await service.actualizarModeloCasa('m1', { precio: 4000 });

        expect(r).toMatchObject({ unidadesArriendo: 1, estado: 'DISPONIBLE' });
        expect(bloqueo.save).toHaveBeenCalledWith(ModeloCasa, expect.objectContaining({ unidadesArriendo: 1, estado: 'DISPONIBLE' }));
      });

      it('el total no se edita aquí: el DTO de edición descarta unidades, pisoDesde, pisoHasta y terminacion', async () => {
        const pipe = new ValidationPipe({ whitelist: true, transform: true });
        const dtoEdicion = await pipe.transform(
          { precio: 4000, unidades: 9, pisoDesde: 1, pisoHasta: 2, terminacion: '01' },
          { type: 'body', metatype: ActualizarModeloCasaDto },
        );
        expect(dtoEdicion).toEqual({ precio: 4000 });
      });
    });

    describe('cambio de proyecto', () => {
      const otroProyecto = '22222222-2222-4222-8222-222222222222';

      it('mueve las unidades con el gestor de la transacción, antes de guardar el modelo', async () => {
        modeloRepo.findOne.mockResolvedValue(existente());
        proyectoRepo.findOne.mockResolvedValue({ id: otroProyecto });
        const mover = jest.spyOn(unidadService, 'moverDeProyecto').mockResolvedValue();

        const r = await service.actualizarModeloCasa('m1', { id_proyecto: otroProyecto });

        expect(mover).toHaveBeenCalledWith(bloqueo, 'm1', otroProyecto);
        expect(mover.mock.invocationCallOrder[0]).toBeLessThan(bloqueo.save.mock.invocationCallOrder[0]);
        expect(r.proyecto).toEqual({ id: otroProyecto });
      });

      it('si moverDeProyecto rechaza (409), no guarda el modelo', async () => {
        modeloRepo.findOne.mockResolvedValue(existente());
        proyectoRepo.findOne.mockResolvedValue({ id: otroProyecto });
        jest.spyOn(unidadService, 'moverDeProyecto').mockRejectedValue(new ConflictException('El número 7 ya existe en el proyecto nuevo'));

        await expect(service.actualizarModeloCasa('m1', { id_proyecto: otroProyecto })).rejects.toBeInstanceOf(ConflictException);
        expect(modeloRepo.save).not.toHaveBeenCalled();
      });

      it('si el proyecto no cambia no mueve unidades', async () => {
        modeloRepo.findOne.mockResolvedValue(existente());
        proyectoRepo.findOne.mockResolvedValue({ id: 'p1' });
        const mover = jest.spyOn(unidadService, 'moverDeProyecto').mockResolvedValue();

        await service.actualizarModeloCasa('m1', { id_proyecto: '11111111-1111-4111-8111-111111111111' });

        expect(mover).not.toHaveBeenCalled();
      });
    });

    it('aplica solo los campos enviados y mapea estacionamiento', async () => {
      modeloRepo.findOne.mockResolvedValue(existente());
      const r = await service.actualizarModeloCasa('m1', { precio: 4000, estacionamiento: 2 });
      expect(r).toMatchObject({ id: 'm1', nombreModelo: 'Casa A', precio: 4000, estacionamientos: 2 });
      expect(r).not.toHaveProperty('estacionamiento');
    });

    it('modelo3dUrl null quita el 3D', async () => {
      modeloRepo.findOne.mockResolvedValue({ ...existente(), modelo3dUrl: M3D });
      const r = await service.actualizarModeloCasa('m1', { modelo3dUrl: null });
      expect(r.modelo3dUrl).toBeNull();
    });

    it('409 si el nombre nuevo ya lo usa otro modelo; mismo nombre no consulta', async () => {
      modeloRepo.findOne.mockResolvedValueOnce(existente()).mockResolvedValueOnce({ id: 'otro' });
      await expect(service.actualizarModeloCasa('m1', { nombreModelo: 'Casa B' })).rejects.toBeInstanceOf(ConflictException);

      modeloRepo.findOne.mockReset().mockResolvedValue(existente());
      await service.actualizarModeloCasa('m1', { nombreModelo: 'Casa A' });
      expect(modeloRepo.findOne).toHaveBeenCalledTimes(1);
    });

    it('409 aunque el otro modelo tenga el nombre con otras mayúsculas; cambiar solo mayúsculas del propio sí se permite', async () => {
      modeloRepo.findOne.mockResolvedValueOnce(existente()).mockResolvedValueOnce({ id: 'otro', nombreModelo: 'casa b' });
      await expect(service.actualizarModeloCasa('m1', { nombreModelo: 'Casa B' })).rejects.toBeInstanceOf(ConflictException);

      // "Casa A" -> "CASA A": la búsqueda sin mayúsculas encuentra al mismo modelo m1.
      modeloRepo.findOne.mockReset().mockResolvedValue(existente());
      const r = await service.actualizarModeloCasa('m1', { nombreModelo: 'CASA A' });
      expect(r.nombreModelo).toBe('CASA A');
    });

    it('cambia proyecto y características validando que existan', async () => {
      modeloRepo.findOne.mockResolvedValue(existente());
      proyectoRepo.findOne.mockResolvedValue(null);
      await expect(service.actualizarModeloCasa('m1', { id_proyecto: 'p2' })).rejects.toBeInstanceOf(NotFoundException);

      caracRepo.findBy.mockResolvedValue([{ id: 1 }]);
      await expect(service.actualizarModeloCasa('m1', { caracteristicasID: [1, 2] })).rejects.toBeInstanceOf(BadRequestException);

      const r = await service.actualizarModeloCasa('m1', { caracteristicasID: [] });
      expect(r.caracteristicas).toEqual([]);
    });

    it('mover el modelo a un strip center -> 400 sin guardar', async () => {
      modeloRepo.findOne.mockResolvedValue(existente());
      proyectoRepo.findOne.mockResolvedValue({ id: 'p2', esStripCenter: true });
      await expect(service.actualizarModeloCasa('m1', { id_proyecto: 'p2' })).rejects.toBeInstanceOf(BadRequestException);
      expect(modeloRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('nombreDisponible', () => {
    it('libre si nadie lo usa', async () => {
      modeloRepo.findOne.mockResolvedValue(null);
      expect(await service.nombreDisponible('Casa Z')).toEqual({ disponible: true });
      // Sin distinguir mayúsculas, igual que el índice único de la BD.
      const { nombreModelo } = modeloRepo.findOne.mock.calls[0][0].where;
      expect(nombreModelo.getSql('nombre_modelo')).toBe('LOWER(nombre_modelo) = LOWER(:nombreModelo)');
      expect(nombreModelo.objectLiteralParameters).toEqual({ nombreModelo: 'Casa Z' });
    });

    it('ocupado si lo usa otro modelo', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'otro' });
      expect(await service.nombreDisponible('Casa A')).toEqual({ disponible: false });
      expect(await service.nombreDisponible('Casa A', 'm1')).toEqual({ disponible: false });
    });

    it('al editar, el nombre propio del modelo cuenta como libre', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1' });
      expect(await service.nombreDisponible('Casa A', 'm1')).toEqual({ disponible: true });
    });
  });

  describe('duplicarModeloCasa', () => {
    const original = () => ({
      id: 'm1', creadoEn: new Date(), nombreModelo: 'Casa A', precio: 3500, activo: true, estado: EstadoModelo.VENDIDO,
      unidades: 5, unidadesReservadas: 2, unidadesVendidas: 3, unidadesArriendo: 1,
      proyecto: { id: 'p1' }, caracteristicas: [{ id: 7 }], imgPrincipal: IMG,
      fotos: [{ id: 'f1', urlImagen: 'https://x/1.jpg', orden: 0 }, { id: 'f2', urlImagen: 'https://x/2.jpg', orden: 1 }],
    });

    it('copia datos, características y fotos como borrador DISPONIBLE con el nombre elegido, en un solo save', async () => {
      modeloRepo.findOne.mockResolvedValueOnce(original()).mockResolvedValueOnce(null);

      const copia = await service.duplicarModeloCasa('m1', 'Casa B');

      // El nombre se busca sin distinguir mayúsculas.
      expect(modeloRepo.findOne.mock.lastCall[0].where.nombreModelo.objectLiteralParameters).toEqual({ nombreModelo: 'Casa B' });
      expect(modeloRepo.save).toHaveBeenCalledTimes(1);
      expect(galeriaRepo.save).not.toHaveBeenCalled();
      const guardado = modeloRepo.save.mock.calls[0][0];
      // Se guarda sin unidades y luego se crean las suyas con el mismo gestor.
      expect(guardado).toMatchObject({
        nombreModelo: 'Casa B', precio: 3500, activo: false, estado: EstadoModelo.DISPONIBLE,
        unidades: 0, unidadesReservadas: 0, unidadesVendidas: 0, unidadesArriendo: 0,
        proyecto: { id: 'p1' }, caracteristicas: [{ id: 7 }], imgPrincipal: IMG,
      });
      expect(copia).toMatchObject({ unidades: 5, estado: EstadoModelo.DISPONIBLE });
      expect(guardado.id).toBeUndefined();
      expect(guardado.creadoEn).toBeUndefined();
      expect(guardado.fotos).toEqual([
        expect.objectContaining({ urlImagen: 'https://x/1.jpg', orden: 0 }),
        expect.objectContaining({ urlImagen: 'https://x/2.jpg', orden: 1 }),
      ]);
      expect(guardado.fotos[0].id).toBeUndefined();
      expect(copia.fotos).toHaveLength(2);
    });

    it('la copia recibe la misma cantidad de unidades, con los siguientes números libres del proyecto y piso null', async () => {
      modeloRepo.findOne.mockResolvedValueOnce({ ...original(), unidades: 3 }).mockResolvedValueOnce(null);
      bloqueo.find.mockResolvedValue([{ numero: '1' }, { numero: '2' }, { numero: '3' }, { numero: 'A-12' }]);

      await service.duplicarModeloCasa('m1', 'Casa B');

      expect(bloqueo.insert).toHaveBeenCalledWith(expect.anything(), [
        { modeloCasa: { id: 'nuevo-id' }, proyecto: { id: 'p1' }, numero: '4', piso: null },
        { modeloCasa: { id: 'nuevo-id' }, proyecto: { id: 'p1' }, numero: '5', piso: null },
        { modeloCasa: { id: 'nuevo-id' }, proyecto: { id: 'p1' }, numero: '6', piso: null },
      ]);
      expect(bloqueo.update).toHaveBeenCalledWith(ModeloCasa, 'nuevo-id', { unidades: 3 });
      expect(bloqueo.update).toHaveBeenCalledWith(ModeloCasa, 'nuevo-id', { estado: 'DISPONIBLE' });
    });

    it('si el original no tiene unidades, la copia tampoco y no inserta nada', async () => {
      modeloRepo.findOne.mockResolvedValueOnce({ ...original(), unidades: 0 }).mockResolvedValueOnce(null);
      expect(await service.duplicarModeloCasa('m1', 'Casa B')).toMatchObject({ unidades: 0 });
      expect(bloqueo.insert).not.toHaveBeenCalled();
    });

    it('409 sin guardar nada si el nombre ya lo usa otro modelo (no inventa sufijos)', async () => {
      modeloRepo.findOne.mockResolvedValueOnce(original()).mockResolvedValueOnce({ id: 'otro', nombreModelo: 'Casa A (copia)' });
      await expect(service.duplicarModeloCasa('m1', 'Casa A (copia)')).rejects.toBeInstanceOf(ConflictException);
      expect(modeloRepo.save).not.toHaveBeenCalled();
    });

    it('409 si se intenta duplicar con el mismo nombre del original', async () => {
      modeloRepo.findOne.mockResolvedValueOnce(original()).mockResolvedValueOnce(original());
      await expect(service.duplicarModeloCasa('m1', 'Casa A')).rejects.toBeInstanceOf(ConflictException);
      expect(modeloRepo.save).not.toHaveBeenCalled();
    });

    it('si falla el guardado propaga el error y no intenta nada más', async () => {
      modeloRepo.findOne.mockResolvedValueOnce(original()).mockResolvedValueOnce(null);
      modeloRepo.save.mockRejectedValueOnce(new Error('BD caída'));
      await expect(service.duplicarModeloCasa('m1', 'Casa B')).rejects.toThrow('BD caída');
      expect(galeriaRepo.save).not.toHaveBeenCalled();
    });

    it('404 si el original no existe', async () => {
      modeloRepo.findOne.mockResolvedValue(null);
      await expect(service.duplicarModeloCasa('m1', 'Casa B')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('eliminarModeloCasa', () => {
    let manager: { findOne: jest.Mock; count: jest.Mock; delete: jest.Mock };
    beforeEach(() => {
      manager = { findOne: jest.fn(async () => ({ id: 'm1', nombreModelo: 'Casa A' })), count: jest.fn(async () => 0), delete: jest.fn() };
      Object.assign(modeloRepo, { manager: { transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)) } });
    });

    it('sin solicitudes lo borra y devuelve su nombre (para la auditoría)', async () => {
      await expect(service.eliminarModeloCasa('m1')).resolves.toEqual({ nombre: 'Casa A' });
      expect(manager.delete).toHaveBeenCalledWith(ModeloCasa, { id: 'm1' });
    });

    it('409 sin borrar nada si tiene solicitudes de clientes', async () => {
      manager.count.mockResolvedValue(2);
      await expect(service.eliminarModeloCasa('m1')).rejects.toThrow('tiene 2 solicitudes de clientes');
      expect(manager.delete).not.toHaveBeenCalled();
    });

    it('404 si no existe', async () => {
      manager.findOne.mockResolvedValue(null);
      await expect(service.eliminarModeloCasa('m1')).rejects.toBeInstanceOf(NotFoundException);
      expect(manager.delete).not.toHaveBeenCalled();
    });
  });

  describe('mostrarModelosCasa', () => {
    const where = () => modeloRepo.find.mock.calls[0][0].where;
    const order = () => modeloRepo.find.mock.calls[0][0].order;

    beforeEach(() => {
      modeloRepo.find.mockResolvedValue([]);
      // Consulta previa de "Arrendar": las casas DISPONIBLE de modelos de venta.
      Object.assign((modeloRepo as unknown as { manager: object }).manager, { find: jest.fn(async () => []) });
    });

    it('sin filtros: solo activos, con proyecto activo, por nombre', async () => {
      await service.mostrarModelosCasa();
      expect(where()).toEqual({ activo: true, proyecto: { activo: true } });
      expect(order()).toEqual({ nombreModelo: 'ASC', fotos: { orden: 'ASC' } });
    });

    it('filtra por proyecto y tipo de operación', async () => {
      await service.mostrarModelosCasa({ id_proyecto: 'p1', tipoOperacion: TipoOperacion.ARRIENDO });
      expect(where()).toEqual({ activo: true, proyecto: { id: 'p1', activo: true }, tipoOperacion: 'ARRIENDO' });
    });

    it('filtra por ubicación (región y comuna) a través del proyecto', async () => {
      await service.mostrarModelosCasa({ id_region: 7, id_ciudad: 3 });
      expect(where().proyecto).toEqual({ activo: true, ciudad: { id: 3, region: { id: 7 } } });
    });

    it('rango de precio en la moneda indicada y mínimos de dormitorios, baños y superficie', async () => {
      await service.mostrarModelosCasa({
        moneda: Moneda.UF, precioMin: 2000, precioMax: 4000, dormitorios: 3, banos: 2, superficieMin: 80, mascotas: true,
      });
      const w = where();
      expect(w.moneda).toBe('UF');
      expect(w.mascotas).toBe(true);
      // El precio se compara con el descuento aplicado, en SQL.
      expect(w.precio).toMatchObject({ type: 'raw', objectLiteralParameters: { precioMin: 2000, precioMax: 4000 } });
      expect(w.precio.getSql('ModeloCasa.precio')).toBe(
        'ModeloCasa.precio * (1 - COALESCE(ModeloCasa.descuentoPct, 0) / 100.0) >= :precioMin AND '
        + 'ModeloCasa.precio * (1 - COALESCE(ModeloCasa.descuentoPct, 0) / 100.0) <= :precioMax');
      expect(w.dormitorios).toMatchObject({ type: 'moreThanOrEqual', value: 3 });
      expect(w.banos).toMatchObject({ type: 'moreThanOrEqual', value: 2 });
      expect(w.superficieConstruida).toMatchObject({ type: 'moreThanOrEqual', value: 80 });
    });

    it('precio solo mínimo o solo máximo', async () => {
      await service.mostrarModelosCasa({ precioMax: 500000 });
      expect(where().precio.getSql('p.precio')).toBe('p.precio * (1 - COALESCE(p.descuentoPct, 0) / 100.0) <= :precioMax');
      await service.mostrarModelosCasa({ precioMin: 100 });
      expect(modeloRepo.find.mock.calls[1][0].where.precio.getSql('p.precio')).toBe('p.precio * (1 - COALESCE(p.descuentoPct, 0) / 100.0) >= :precioMin');
    });

    it('ordenar por precio usa el precio con descuento', async () => {
      modeloRepo.find.mockResolvedValue([
        { id: 'a', precio: 3000, descuentoPct: null },
        { id: 'b', precio: 3200, descuentoPct: 10 },
        { id: 'c', precio: 2900, descuentoPct: null },
      ]);
      const ids = async (orden: 'precio_asc' | 'precio_desc') => (await service.mostrarModelosCasa({ orden })).map((m) => m.id);
      expect(await ids('precio_asc')).toEqual(['b', 'c', 'a']);
      expect(await ids('precio_desc')).toEqual(['a', 'c', 'b']);
    });

    it('mascotas=false también filtra', async () => {
      await service.mostrarModelosCasa({ mascotas: false });
      expect(where().mascotas).toBe(false);
    });

    it.each([
      ['precio_asc', { precio: 'ASC' }],
      ['precio_desc', { precio: 'DESC' }],
      ['superficie_desc', { superficieConstruida: 'DESC' }],
      ['recientes', { creadoEn: 'DESC' }],
    ] as const)('orden %s', async (orden, esperado) => {
      await service.mostrarModelosCasa({ orden });
      expect(order()).toEqual({ ...esperado, fotos: { orden: 'ASC' } });
    });

    describe('casas en arriendo', () => {
      const unidadesFind = () => (modeloRepo as unknown as { manager: { find: jest.Mock } }).manager.find;
      const conCasas = (...casas: { modelo: string; renta: number }[]) =>
        unidadesFind().mockResolvedValue(casas.map(({ modelo, renta }) => ({ id: `u-${modelo}-${renta}`, renta, modeloCasa: { id: modelo } })));
      const modelo = (id: string, tipoOperacion: string, precio: number) => ({ id, tipoOperacion, precio, moneda: 'CLP' });

      it('"Arrendar" sin casas de venta en arriendo: la consulta es la de siempre, un solo where', async () => {
        await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO });
        expect(where()).toEqual({ activo: true, proyecto: { activo: true }, tipoOperacion: 'ARRIENDO' });
      });

      it('"Arrendar" suma los modelos de venta con una casa DISPONIBLE: OR entre la rama ARRIENDO y la rama de venta por ids', async () => {
        conCasas({ modelo: 'v1', renta: 450000 }, { modelo: 'v1', renta: 500000 }, { modelo: 'v2', renta: 300000 });
        await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, moneda: Moneda.CLP, precioMax: 600000, dormitorios: 3, id_proyecto: 'p1' });
        const [rama, venta] = where();
        const comun = { activo: true, proyecto: { id: 'p1', activo: true } };
        expect(rama).toMatchObject({ ...comun, tipoOperacion: 'ARRIENDO', moneda: 'CLP' });
        expect(rama.precio).toMatchObject({ type: 'raw', objectLiteralParameters: { precioMax: 600000 } });
        expect(venta).toMatchObject({ ...comun, tipoOperacion: 'VENTA' });
        expect(venta.dormitorios).toMatchObject({ type: 'moreThanOrEqual', value: 3 });
        expect(venta.id.value).toEqual(['v1', 'v2']);
        // La rama de venta no filtra por moneda ni por precio: eso lo resolvió la consulta de casas.
        expect(venta.moneda).toBeUndefined();
        expect(venta.precio).toBeUndefined();
      });

      it('la consulta de casas pide solo DISPONIBLE, dentro del rango de renta y con los mismos filtros del modelo', async () => {
        await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, precioMin: 100000, precioMax: 500000, mascotas: true });
        expect(unidadesFind()).toHaveBeenCalledTimes(1);
        const { where: donde } = unidadesFind().mock.calls[0][1];
        expect(donde.arriendo).toBe('DISPONIBLE');
        expect(donde.renta).toMatchObject({ type: 'between', value: [100000, 500000] });
        expect(donde.modeloCasa).toMatchObject({ activo: true, proyecto: { activo: true }, tipoOperacion: 'VENTA', mascotas: true });
      });

      it('con precioMax solo cuenta la renta que cabe: 450000 entra con 500000 y la consulta pide 400000 para el otro caso', async () => {
        await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, precioMax: 500000 });
        expect(unidadesFind().mock.calls[0][1].where.renta).toMatchObject({ type: 'lessThanOrEqual', value: 500000 });
        await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, precioMax: 400000 });
        expect(unidadesFind().mock.calls[1][1].where.renta).toMatchObject({ type: 'lessThanOrEqual', value: 400000 });
      });

      it('sin filtro de precio la consulta de casas no limita la renta', async () => {
        await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO });
        expect(unidadesFind().mock.calls[0][1].where.renta).toBeUndefined();
      });

      it('con moneda=UF no entra ningún modelo de venta: ni consulta las casas (rentas en pesos)', async () => {
        await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, moneda: Moneda.UF, precioMax: 20 });
        expect(unidadesFind()).not.toHaveBeenCalled();
        expect(where()).toMatchObject({ tipoOperacion: 'ARRIENDO', moneda: 'UF' });
        expect(Array.isArray(where())).toBe(false);
      });

      it.each([[undefined], [TipoOperacion.VENTA]])('tipoOperacion=%s no consulta las casas ni cambia el where', async (tipoOperacion) => {
        await service.mostrarModelosCasa({ tipoOperacion, precioMax: 500000 });
        expect(unidadesFind()).not.toHaveBeenCalled();
        expect(Array.isArray(where())).toBe(false);
      });

      it('orden por precio: los de venta valen su renta más baja, entre los de arriendo', async () => {
        conCasas({ modelo: 'v1', renta: 700000 }, { modelo: 'v1', renta: 450000 });
        modeloRepo.find.mockResolvedValue([modelo('a1', 'ARRIENDO', 600000), modelo('v1', 'VENTA', 3500), modelo('a2', 'ARRIENDO', 300000)]);
        const asc = await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, orden: 'precio_asc' });
        expect(asc.map((m) => m.id)).toEqual(['a2', 'v1', 'a1']);
        const desc = await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, orden: 'precio_desc' });
        expect(desc.map((m) => m.id)).toEqual(['a1', 'v1', 'a2']);
      });

      it('los otros órdenes no se tocan en memoria', async () => {
        conCasas({ modelo: 'v1', renta: 450000 });
        modeloRepo.find.mockResolvedValue([modelo('a1', 'ARRIENDO', 600000), modelo('v1', 'VENTA', 3500)]);
        const lista = await service.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, orden: 'recientes' });
        expect(lista.map((m) => m.id)).toEqual(['a1', 'v1']);
      });
    });

    describe('arriendos de la respuesta pública', () => {
      const casas = [{ id: 'u1', numero: '9', renta: 450000 }];

      it('cada modelo trae sus casas DISPONIBLE, pedidas todas juntas, y [] si no tiene', async () => {
        const pedir = jest.spyOn(unidadService, 'arriendosDisponibles').mockResolvedValue(new Map([['m1', casas]]));
        modeloRepo.find.mockResolvedValue([{ id: 'm1', nombreModelo: 'Roble' }, { id: 'm2', nombreModelo: 'Pino' }]);
        const lista = await service.mostrarModelosCasa();
        expect(pedir).toHaveBeenCalledTimes(1);
        expect(pedir).toHaveBeenCalledWith(['m1', 'm2']);
        expect(lista).toMatchObject([{ id: 'm1', arriendos: casas }, { id: 'm2', arriendos: [] }]);
      });

      it('la ficha del modelo también', async () => {
        const pedir = jest.spyOn(unidadService, 'arriendosDisponibles').mockResolvedValue(new Map([['m1', casas]]));
        modeloRepo.findOne.mockResolvedValue({ id: 'm1', nombreModelo: 'Roble' });
        await expect(service.obtenerModeloByID('m1')).resolves.toMatchObject({ id: 'm1', arriendos: casas });
        expect(pedir).toHaveBeenCalledWith(['m1']);
      });

      it('un modelo inexistente sigue siendo 404 y no consulta casas', async () => {
        const pedir = jest.spyOn(unidadService, 'arriendosDisponibles');
        modeloRepo.findOne.mockResolvedValue(null);
        await expect(service.obtenerModeloByID('x')).rejects.toBeInstanceOf(NotFoundException);
        expect(pedir).not.toHaveBeenCalled();
      });
    });
  });

  it('obtenerModeloByID lanza 404 si no existe', async () => {
    modeloRepo.findOne.mockResolvedValue(null);
    await expect(service.obtenerModeloByID('x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('listarModelosAdmin excluye las casas de particulares (se administran en Arriendos)', async () => {
    modeloRepo.find.mockResolvedValue([]);
    await service.listarModelosAdmin();
    expect(modeloRepo.find.mock.calls[0][0].where).toEqual({ proyecto: { deParticular: false } });
  });

  describe('fotos', () => {
    it('agregarFoto usa la cantidad actual como orden por defecto', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1' });
      galeriaRepo.findOne.mockResolvedValue(null);
      galeriaRepo.count.mockResolvedValue(3);

      const foto = await service.agregarFoto('m1', { urlImagen: FOTO });
      expect(foto).toEqual({ id: 'nuevo-id', urlImagen: FOTO, orden: 3 });
    });

    it('agregarFoto respeta orden 0 explícito', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1' });
      galeriaRepo.findOne.mockResolvedValue(null);
      galeriaRepo.count.mockResolvedValue(5);

      const foto = await service.agregarFoto('m1', { urlImagen: FOTO, orden: 0 });
      expect(foto.orden).toBe(0);
    });

    it('agregarFoto 409 si la foto ya está en la galería', async () => {
      modeloRepo.findOne.mockResolvedValue({ id: 'm1' });
      galeriaRepo.findOne.mockResolvedValue({ id: 'f1' });
      await expect(
        service.agregarFoto('m1', { urlImagen: FOTO }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('agregarFoto 404 si el modelo no existe', async () => {
      modeloRepo.findOne.mockResolvedValue(null);
      await expect(
        service.agregarFoto('m1', { urlImagen: FOTO }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('eliminarFoto borra la foto del modelo indicado', async () => {
      galeriaRepo.findOne.mockResolvedValue({ id: 'f1' });
      await service.eliminarFoto('m1', 'f1');
      expect(galeriaRepo.findOne).toHaveBeenCalledWith({ where: { id: 'f1', modeloCasa: { id: 'm1' } } });
      expect(galeriaRepo.remove).toHaveBeenCalledWith({ id: 'f1' });
    });

    it('eliminarFoto 404 si la foto no pertenece al modelo', async () => {
      galeriaRepo.findOne.mockResolvedValue(null);
      await expect(service.eliminarFoto('m1', 'f1')).rejects.toBeInstanceOf(NotFoundException);
    });

    describe('ordenarFotos', () => {
      const fotos = () => [
        { id: 'f1', urlImagen: 'https://x/1.jpg', orden: 0 },
        { id: 'f2', urlImagen: 'https://x/2.jpg', orden: 1 },
        { id: 'f3', urlImagen: 'https://x/3.jpg', orden: 2 },
      ];

      it('asigna el orden según la posición en la lista, en un solo save', async () => {
        galeriaRepo.find.mockResolvedValue(fotos());
        const res = await service.ordenarFotos('m1', ['f3', 'f1', 'f2']);
        expect(galeriaRepo.find).toHaveBeenCalledWith({ where: { modeloCasa: { id: 'm1' } } });
        expect(galeriaRepo.save).toHaveBeenCalledTimes(1);
        expect(res.map((f) => [f.id, f.orden])).toEqual([['f3', 0], ['f1', 1], ['f2', 2]]);
      });

      it.each([
        ['falta una foto', ['f1', 'f2']],
        ['sobra una foto ajena', ['f1', 'f2', 'f3', 'otra']],
        ['cambia una por otra ajena', ['f1', 'f2', 'otra']],
      ])('400 si %s', async (_caso, ids) => {
        galeriaRepo.find.mockResolvedValue(fotos());
        await expect(service.ordenarFotos('m1', ids)).rejects.toBeInstanceOf(BadRequestException);
        expect(galeriaRepo.save).not.toHaveBeenCalled();
      });
    });
  });
});
