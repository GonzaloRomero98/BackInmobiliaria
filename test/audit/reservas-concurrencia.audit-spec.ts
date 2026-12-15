// Pruebas de reservas y retención contra PostgreSQL real, sin mocks.
// Requiere una BD desechable (AUDIT_DB_*) y se ejecuta con test/audit/jest-audit.json.
import { DataSource, In, Repository } from 'typeorm';
import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { migraciones } from '../../src/migrations';
import { Usuario } from '../../src/modules/usuario/entities/usuario.entity';
import { Rol } from '../../src/modules/rol/entities/rol.entity';
import { Proyecto } from '../../src/modules/proyecto/entities/proyecto.entity';
import { NormativaProyecto } from '../../src/modules/proyecto/entities/normativaProyecto.entity';
import { Ciudad } from '../../src/modules/ubicacion/entities/ciudad.entity';
import { Region } from '../../src/modules/ubicacion/entities/region.entity';
import { ModeloCasa } from '../../src/modules/modeloCasa/entities/modeloCasa.entity';
import { GaleriaModeloCasa } from '../../src/modules/modeloCasa/entities/galeriaModeloCasa.entity';
import { Caracteristica } from '../../src/modules/caracteristicas/entities/caracteristica.entity';
import { Solicitud } from '../../src/modules/solicitud/entities/solicitud.entity';
import { NotaSolicitud } from '../../src/modules/solicitud/entities/notaSolicitud.entity';
import { Cotizacion } from '../../src/modules/solicitud/entities/cotizacion.entity';
import { Reserva } from '../../src/modules/reserva/entities/reserva.entity';
import { Auditoria } from '../../src/modules/auditoria/entities/auditoria.entity';
import { ReservaService } from '../../src/modules/reserva/reserva.service';
import { CorreoService } from '../../src/modules/correo/correo.service';
import { SolicitudService } from '../../src/modules/solicitud/solicitud.service';
import { AuditoriaService } from '../../src/modules/auditoria/auditoria.service';
import { EstadoReserva } from '../../src/modules/reserva/reserva.enum';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from '../../src/modules/auth/auth.service';
import { UsuarioService } from '../../src/modules/usuario/usuario.service';
import { SesionCerrada } from '../../src/modules/auth/entities/sesionCerrada.entity';
import { ProyectoService } from '../../src/modules/proyecto/proyecto.service';
import { RolService } from '../../src/modules/rol/rol.service';
import { S3Service } from '../../src/modules/s3/s3.service';
import { Local } from '../../src/modules/proyecto/entities/local.entity';
import { Unidad } from '../../src/modules/unidad/entities/unidad.entity';
import { UnidadService } from '../../src/modules/unidad/unidad.service';
import { ModeloCasaService } from '../../src/modules/modeloCasa/modelo-casa.service';
import { LocalService } from '../../src/modules/proyecto/local.service';
import { EstadoLocal } from '../../src/modules/proyecto/proyecto.enum';
import { Moneda, TipoOperacion } from '../../src/modules/modeloCasa/modelo-casa.enum';

const env = process.env;
let ds: DataSource;
let reservas: ReservaService;
let solicitudes: SolicitudService;
let unidadesServicio: UnidadService;
let modelos: Repository<ModeloCasa>;
let proyecto: Proyecto;
let n = 0;
let numeroUnidad = 0;
const ID_USUARIO = '00000000-0000-4000-8000-000000000001';

// El modelo nace con sus unidades reales (numeradas sin repetir en el proyecto), como al crearlo desde el admin.
// Si el test agrega unidades con el servicio (que numera solo), usa un proyecto propio para no chocar con estos números.
async function crearModelo(unidades: number, enProyecto = proyecto): Promise<ModeloCasa> {
  const modelo = await modelos.save(modelos.create({
    nombreModelo: `Audit ${++n}`, tipoOperacion: 'VENTA', dormitorios: 3, banos: 2,
    superficieConstruida: 80, superficieTerreno: 150, precio: 3000, moneda: 'UF',
    imgPrincipal: 'https://ejemplo/img.png', unidades, proyecto: enProyecto,
  }));
  await ds.getRepository(Unidad).save(Array.from({ length: unidades }, () => ({ modeloCasa: modelo, proyecto: enProyecto, numero: String(++numeroUnidad) })));
  return modelo;
}

const primeraUnidad = (modelo: ModeloCasa) =>
  ds.getRepository(Unidad).findOneOrFail({ where: { modeloCasa: { id: modelo.id } }, order: { numero: 'ASC' } });

const unidadLibre = (modelo: ModeloCasa) => ds.getRepository(Unidad).createQueryBuilder('u')
  .where('u.id_modelo_casa = :id', { id: modelo.id })
  .andWhere(`NOT EXISTS (SELECT 1 FROM reserva r WHERE r.id_unidad = u.id AND r.estado IN ('RESERVADA','VENDIDA'))`)
  .getOneOrFail();

const crearReserva = (s: Solicitud, unidad: Unidad) =>
  reservas.crear({ id_solicitud: s.id, rut: '12345678-5', id_unidad: unidad.id }, ID_USUARIO);

// Reserva la primera unidad libre del modelo de la solicitud y devuelve la reserva.
const reservar = async (s: Solicitud) => (await crearReserva(s, await unidadLibre(s.modeloCasa!))).reserva;

async function crearSolicitud(modelo: ModeloCasa, correo = `p${++n}@audit.cl`, creadoEn?: Date): Promise<Solicitud> {
  const s = await ds.getRepository(Solicitud).save({
    nombre: 'Ana', apellido: 'Pérez', correo, celular: '+56912345678', modeloCasa: modelo, consentimientoEn: new Date(),
  });
  if (creadoEn) await ds.query(`UPDATE solicitud SET creado_en = $1 WHERE id = $2`, [creadoEn, s.id]);
  return s;
}

const recargar = (id: string) => modelos.findOneByOrFail({ id });

beforeAll(async () => {
  ds = new DataSource({
    type: 'postgres', host: env.AUDIT_DB_HOST ?? 'localhost', port: Number(env.AUDIT_DB_PORT ?? 5434),
    username: env.AUDIT_DB_USER ?? 'postgres', password: env.AUDIT_DB_PASSWORD ?? 'auditoria',
    database: env.AUDIT_DB_NAME ?? 'auditoria',
    entities: [Usuario, Rol, Proyecto, NormativaProyecto, Ciudad, Region, ModeloCasa, GaleriaModeloCasa,
      Caracteristica, Solicitud, NotaSolicitud, Cotizacion, Reserva, Auditoria, SesionCerrada, Local, Unidad],
    migrations: migraciones, dropSchema: true, extra: { max: 20 },
  });
  await ds.initialize();
  await ds.runMigrations();

  const region = await ds.getRepository(Region).save({ nombre: 'Maule' });
  const ciudad = await ds.getRepository(Ciudad).save({ nombre: 'Curicó', region });
  proyecto = await ds.getRepository(Proyecto).save({ nombre: 'Proyecto auditoría', descripcion: 'x', ciudad });
  modelos = ds.getRepository(ModeloCasa);

  reservas = new ReservaService(ds, new UnidadService(ds));
  unidadesServicio = new UnidadService(ds);
  const auditoria = new AuditoriaService(ds.getRepository(Auditoria), ds.getRepository(Proyecto),
    ds.getRepository(ModeloCasa), ds.getRepository(Usuario), ds);
  solicitudes = new SolicitudService(ds.getRepository(Solicitud), modelos,
    new ConfigService({ SOLICITUD_RETENCION_DIAS: '365' }), auditoria, ds.getRepository(Reserva),
    ds.getRepository(NotaSolicitud), ds.getRepository(Cotizacion), new CorreoService(new ConfigService({})), ds.getRepository(Local));
}, 120_000);

afterAll(async () => { await ds?.destroy(); });

describe('RF-11 Reservas (PostgreSQL real)', () => {
  it('10 reservas simultáneas de solicitudes distintas sobre la MISMA unidad: solo 1 tiene éxito', async () => {
    const modelo = await crearModelo(1);
    const unidad = await primeraUnidad(modelo);
    const sols = await Promise.all(Array.from({ length: 10 }, () => crearSolicitud(modelo)));
    const resultados = await Promise.allSettled(sols.map((s) => crearReserva(s, unidad)));

    const ok = resultados.filter((r) => r.status === 'fulfilled');
    const rechazos = resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(rechazos).toHaveLength(9);
    rechazos.forEach((r) => {
      expect(r.reason).toBeInstanceOf(ConflictException);
      expect(r.reason.message).toBe('Esa unidad ya fue reservada');
    });
    const m = await recargar(modelo.id);
    expect(m.unidadesReservadas).toBe(1);
    expect(m.estado).toBe('RESERVADO');
    expect(await ds.getRepository(Reserva).count({ where: { solicitud: { modeloCasa: { id: modelo.id } } } })).toBe(1);
  });

  it('2 reservas simultáneas sobre unidades distintas del mismo modelo: ganan las dos', async () => {
    const modelo = await crearModelo(3);
    const [a, b] = await Promise.all([crearSolicitud(modelo), crearSolicitud(modelo)]);
    const [u1, u2] = await ds.getRepository(Unidad).find({ where: { modeloCasa: { id: modelo.id } }, order: { numero: 'ASC' }, take: 2 });
    const resultados = await Promise.allSettled([crearReserva(a, u1), crearReserva(b, u2)]);

    expect(resultados.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const m = await recargar(modelo.id);
    expect(m.unidadesReservadas).toBe(2);
    expect(m.estado).toBe('DISPONIBLE');
  });

  it('el estado del modelo cuenta las casas en arriendo: DISPONIBLE solo si queda alguna disponible para arrendar', async () => {
    const modelo = await crearModelo(2);
    const [u1, u2] = await ds.getRepository(Unidad).find({ where: { modeloCasa: { id: modelo.id } }, order: { numero: 'ASC' } });
    const { reserva } = await crearReserva(await crearSolicitud(modelo), u1);
    await reservas.cambiarEstado(reserva.id, EstadoReserva.VENDIDA);
    expect((await recargar(modelo.id)).estado).toBe('DISPONIBLE');
    const recalcular = () => ds.transaction((m) => unidadesServicio.recalcularModelo(m, modelo.id));

    // La otra casa vuelve al arriendo, disponible: sin libres para la venta, el modelo sigue DISPONIBLE.
    await ds.query(`UPDATE unidad SET arriendo = 'DISPONIBLE', renta = 350000 WHERE id = $1`, [u2.id]);
    await ds.query(`UPDATE modelo_casa SET unidades_arriendo = 1 WHERE id = $1`, [modelo.id]);
    await recalcular();
    expect((await recargar(modelo.id)).estado).toBe('DISPONIBLE');

    // Arrendada: ya no hay nada que ofrecer.
    await ds.query(`UPDATE unidad SET arriendo = 'ARRENDADA' WHERE id = $1`, [u2.id]);
    await recalcular();
    expect((await recargar(modelo.id)).estado).toBe('VENDIDO');
  });

  // Unidades distintas a propósito: así el único 409 posible es el de la solicitud (la unidad repetida ya la cubre la prueba de arriba).
  it('5 reservas simultáneas de la MISMA solicitud sobre unidades distintas: solo 1 activa, 409 "ya tiene una reserva activa" al resto', async () => {
    const modelo = await crearModelo(5);
    const s = await crearSolicitud(modelo);
    const unidades = await ds.getRepository(Unidad).find({ where: { modeloCasa: { id: modelo.id } }, order: { numero: 'ASC' } });
    const resultados = await Promise.allSettled(unidades.map((u) => crearReserva(s, u)));

    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rechazos = resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rechazos).toHaveLength(4);
    rechazos.forEach((r) => {
      expect(r.reason).toBeInstanceOf(ConflictException);
      expect(r.reason.message).toBe('La solicitud ya tiene una reserva activa');
    });
    expect((await recargar(modelo.id)).unidadesReservadas).toBe(1);
  });

  it('3 envíos simultáneos con otroModelo de la misma solicitud sobre la misma unidad: 1 reserva y 1 sola solicitud nueva', async () => {
    // Las notas guardan al usuario con una llave foránea: tiene que existir de verdad.
    const rol = await ds.getRepository(Rol).save({ nombre: 'SECRETARIO' });
    await ds.getRepository(Usuario).save({ id: ID_USUARIO, correo: 'secretaria@audit.cl', contrasena: 'hash', nombre: 'Sara', rol });
    const origen = await crearModelo(1);
    const destino = await crearModelo(2);
    const s = await crearSolicitud(origen, `otro${++n}@audit.cl`);
    const unidad = await primeraUnidad(destino);
    const resultados = await Promise.allSettled(Array.from({ length: 3 }, () =>
      reservas.crear({ id_solicitud: s.id, rut: '12345678-5', id_unidad: unidad.id, otroModelo: true }, ID_USUARIO)));

    const ok = resultados.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof reservas.crear>>> => r.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected').forEach((r) => {
      expect(r.reason).toBeInstanceOf(ConflictException);
      expect(r.reason.message).toBe('Esa unidad ya fue reservada');
    });

    // Los rechazados deshicieron su solicitud nueva y sus notas: queda una sola de cada cosa.
    const nuevas = await ds.getRepository(Solicitud).find({ where: { correo: s.correo, modeloCasa: { id: destino.id } } });
    expect(nuevas.map((x) => x.id)).toEqual([ok[0].value.idSolicitud]);
    expect(await ds.getRepository(Solicitud).count({ where: { modeloCasa: { id: destino.id } } })).toBe(1);
    expect(await ds.getRepository(NotaSolicitud).count({ where: { solicitud: { id: In([s.id, nuevas[0].id]) } } })).toBe(2);
    expect(await ds.getRepository(Reserva).count({ where: { unidad: { id: unidad.id } } })).toBe(1);
    expect((await recargar(destino.id)).unidadesReservadas).toBe(1);
    expect((await recargar(origen.id)).unidadesReservadas).toBe(0);
  });

  it('agregar unidades y reservar a la vez en el mismo modelo: terminan sin bloquearse y los contadores cuadran', async () => {
    const aparte = await ds.getRepository(Proyecto).save({ nombre: 'Proyecto concurrente', descripcion: 'x', ciudad: proyecto.ciudad });
    const modelo = await crearModelo(3, aparte);
    const sols = await Promise.all(Array.from({ length: 3 }, () => crearSolicitud(modelo)));
    const libres = await ds.getRepository(Unidad).find({ where: { modeloCasa: { id: modelo.id } }, order: { numero: 'ASC' } });

    const resultados = await Promise.allSettled([
      crearReserva(sols[0], libres[0]),
      unidadesServicio.agregar(modelo.id, { cantidad: 4 }),
      crearReserva(sols[1], libres[1]),
      unidadesServicio.agregar(modelo.id, { cantidad: 2 }),
      crearReserva(sols[2], libres[2]),
    ]);

    expect(resultados.map((r) => r.status)).toEqual(Array(5).fill('fulfilled'));
    const m = await recargar(modelo.id);
    expect(m.unidades).toBe(9);
    expect(m.unidades).toBe(await ds.getRepository(Unidad).countBy({ modeloCasa: { id: modelo.id } }));
    expect(m.unidadesReservadas).toBe(3);
    expect(m.unidadesReservadas).toBe(await ds.getRepository(Reserva).countBy({ unidad: { modeloCasa: { id: modelo.id } }, estado: EstadoReserva.RESERVADA }));
    expect(m.estado).toBe('DISPONIBLE');
    // Los números nuevos no se repiten dentro del proyecto.
    const numeros = (await ds.getRepository(Unidad).find({ where: { proyecto: { id: aparte.id } } })).map((u) => u.numero);
    expect(new Set(numeros).size).toBe(numeros.length);
  });

  it('VENDIDA y ANULADA son estados finales; cambios simultáneos aplican solo uno', async () => {
    const modelo = await crearModelo(3);
    const r1 = await reservar(await crearSolicitud(modelo));
    const r2 = await reservar(await crearSolicitud(modelo));

    // Una venta conserva su unidad: la devolución por no pago depende de eso.
    const s3 = await crearSolicitud(modelo);
    const unidad3 = await unidadLibre(modelo);
    const r3 = (await crearReserva(s3, unidad3)).reserva;
    await reservas.cambiarEstado(r3.id, EstadoReserva.VENDIDA);
    expect((await ds.query(`SELECT id_unidad FROM reserva WHERE id = $1`, [r3.id]))[0].id_unidad).toBe(unidad3.id);
    expect((await unidadesServicio.listarDeModelo(modelo.id)).find((u) => u.id === unidad3.id)?.estado).toBe('VENDIDA');

    const carrera = await Promise.allSettled([
      reservas.cambiarEstado(r1.id, EstadoReserva.VENDIDA),
      reservas.cambiarEstado(r1.id, EstadoReserva.ANULADA),
      reservas.cambiarEstado(r1.id, EstadoReserva.VENDIDA),
    ]);
    expect(carrera.filter((r) => r.status === 'fulfilled')).toHaveLength(1);

    await reservas.cambiarEstado(r2.id, EstadoReserva.ANULADA);
    await expect(reservas.cambiarEstado(r2.id, EstadoReserva.VENDIDA)).rejects.toBeInstanceOf(BadRequestException);

    const m = await recargar(modelo.id);
    expect(m.unidadesReservadas).toBe(0);
    // La venta de r3 más, como mucho, la de r1.
    expect(m.unidadesReservadas + m.unidadesVendidas).toBeLessThanOrEqual(2);
  });

  it('anular libera la unidad y la misma solicitud puede volver a reservar', async () => {
    const modelo = await crearModelo(1);
    const s = await crearSolicitud(modelo);
    const r = await reservar(s);
    await reservas.cambiarEstado(r.id, EstadoReserva.ANULADA);
    expect((await recargar(modelo.id)).estado).toBe('DISPONIBLE');
    await expect(reservar(s)).resolves.toBeDefined();
  });
});

describe('Retención de la auditoría: 2 años (PostgreSQL real)', () => {
  it('borra solo el comienzo de la cadena con más de 2 años, la verificación sigue íntegra y lo reciente no se puede borrar', async () => {
    const auditoria = new AuditoriaService(ds.getRepository(Auditoria), ds.getRepository(Proyecto),
      ds.getRepository(ModeloCasa), ds.getRepository(Usuario), ds);
    await ds.query('ALTER TABLE auditoria DISABLE TRIGGER auditoria_sin_truncate');
    await ds.query('TRUNCATE auditoria');
    await ds.query('ALTER TABLE auditoria ENABLE TRIGGER auditoria_sin_truncate');
    for (let i = 1; i <= 5; i++) await auditoria.registrar({ accion: `PRUEBA_${i}`, exito: true });
    const viejos = ['1', '2', '4'];
    await ds.query('ALTER TABLE auditoria DISABLE TRIGGER auditoria_sin_cambios');
    await ds.query(`UPDATE auditoria SET fecha = now() - interval '3 years' WHERE secuencia = ANY($1::bigint[])`, [viejos]);
    for (const s of ['1', '2', '3', '4', '5']) {
      await ds.query(`UPDATE auditoria a SET hash_anterior = (SELECT hash FROM auditoria WHERE secuencia = a.secuencia - 1) WHERE secuencia = $1`, [s]);
      await ds.query('UPDATE auditoria a SET hash = auditoria_hash(a) WHERE secuencia = $1', [s]);
    }
    await ds.query('ALTER TABLE auditoria ENABLE TRIGGER auditoria_sin_cambios');
    expect((await auditoria.verificar()).integra).toBe(true);

    await expect(ds.query('DELETE FROM auditoria WHERE secuencia = 3')).rejects.toThrow('solo inserción');
    await expect(ds.query('TRUNCATE auditoria')).rejects.toThrow('solo inserción');

    // Solo el 1 y el 2: el 4 es antiguo, pero borrarlo dejaría un hueco detrás del 3.
    expect(await auditoria.purgarVencidos()).toBe(2);
    const quedan = await ds.getRepository(Auditoria).find({ order: { secuencia: 'ASC' } });
    expect(quedan.map((r) => r.accion)).toEqual(['PRUEBA_3', 'PRUEBA_4', 'PRUEBA_5', 'RETENCION_AUDITORIA']);
    expect(quedan[3].detalle).toMatchObject({ eliminados: 2, hastaSecuencia: '2' });
    expect(await auditoria.verificar()).toMatchObject({ integra: true, problemas: [] });

    await ds.query('ALTER TABLE auditoria DISABLE TRIGGER auditoria_sin_cambios');
    await ds.query('DELETE FROM auditoria WHERE secuencia = 4');
    await ds.query('ALTER TABLE auditoria ENABLE TRIGGER auditoria_sin_cambios');
    expect((await auditoria.verificar()).problemas).toEqual([{ secuencia: '5', problema: 'faltan_anteriores' }]);
  });
});

describe('RF-14 Privacidad y retención (PostgreSQL real)', () => {
  it('supresión por correo sin distinguir mayúsculas; 409 con reserva activa; vuelve a ser eliminable al anular', async () => {
    const modelo = await crearModelo(3);
    await crearSolicitud(modelo, 'Titular@Audit.cl');
    const conReserva = await crearSolicitud(modelo, 'titular@audit.cl');
    const r = await reservar(conReserva);

    await expect(solicitudes.eliminarPorCorreo('TITULAR@AUDIT.CL')).rejects.toBeInstanceOf(ConflictException);
    expect(await ds.getRepository(Solicitud).count({ where: { modeloCasa: { id: modelo.id } } })).toBe(2);

    await reservas.cambiarEstado(r.id, EstadoReserva.ANULADA);
    await expect(solicitudes.eliminarPorCorreo('TITULAR@AUDIT.CL')).resolves.toEqual({ eliminadas: 2 });
  });

  it('retención: borra > 365 días, conserva las recientes y las que tienen reserva activa o venta; queda auditado', async () => {
    const modelo = await crearModelo(5);
    const viejo = new Date(Date.now() - 400 * 24 * 3600 * 1000);
    const vieja = await crearSolicitud(modelo, undefined, viejo);
    const viejaReservada = await crearSolicitud(modelo, undefined, viejo);
    const viejaVendida = await crearSolicitud(modelo, undefined, viejo);
    const reciente = await crearSolicitud(modelo);
    await reservar(viejaReservada);
    const rv = await reservar(viejaVendida);
    await reservas.cambiarEstado(rv.id, EstadoReserva.VENDIDA);

    await solicitudes.eliminarVencidas();
    const quedan = (await ds.getRepository(Solicitud).find({ where: { modeloCasa: { id: modelo.id } } })).map((s) => s.id);
    expect(quedan).not.toContain(vieja.id);
    expect(quedan).toEqual(expect.arrayContaining([viejaReservada.id, viejaVendida.id, reciente.id]));
    expect(await ds.getRepository(Auditoria).count({ where: { accion: 'RETENCION_SOLICITUDES' } })).toBeGreaterThan(0);
  });
});

describe('Strip centers: consultas por un local (PostgreSQL real)', () => {
  let strip: Proyecto;
  let locales: LocalService;
  let proyectosServicio: ProyectoService;
  const consulta = (local: Local, correo = `loc${++n}@audit.cl`) => solicitudes.crearSolicitud({
    nombre: 'Rita', apellido: 'Mora', correo, celular: '+56944444444', id_local: local.id, aceptaPrivacidad: true,
  });

  beforeAll(async () => {
    const ciudad = (await ds.getRepository(Ciudad).find({ take: 1 }))[0];
    strip = await ds.getRepository(Proyecto).save({ nombre: 'Strip auditoría', descripcion: 'x', ciudad, esStripCenter: true });
    locales = new LocalService(ds.getRepository(Local), ds.getRepository(Proyecto));
    proyectosServicio = new ProyectoService(ds.getRepository(Proyecto), ds.getRepository(Ciudad), ds.getRepository(NormativaProyecto), {} as never, {} as never);
  });
  // Las pruebas de migraciones de más abajo revierten StripCenters, que se niega si quedan strip centers o consultas por locales.
  afterAll(async () => {
    await ds.query(`DELETE FROM solicitud WHERE id_local IS NOT NULL`);
    await ds.query(`DELETE FROM proyecto WHERE es_strip_center`);
  });

  it('la consulta guarda el local sin modelo; el CHECK rechaza una solicitud sin destino o con los dos', async () => {
    const local = await locales.crear(strip.id, { numero: '1', superficie: 40, renta: 15, moneda: Moneda.UF });
    const s = await consulta(local);
    const [fila] = await ds.query(`SELECT id_local, id_modelo_casa FROM solicitud WHERE id = $1`, [s.id]);
    expect(fila).toEqual({ id_local: local.id, id_modelo_casa: null });

    const modelo = await crearModelo(1);
    const insertar = (idModelo: string | null, idLocal: string | null) => ds.query(
      `INSERT INTO solicitud (nombre, apellido, correo, celular, id_modelo_casa, id_local) VALUES ('A', 'B', 'c@d.cl', '+56911111111', $1, $2)`, [idModelo, idLocal]);
    await expect(insertar(null, null)).rejects.toMatchObject({ constraint: 'CK_solicitud_destino' });
    await expect(insertar(modelo.id, local.id)).rejects.toMatchObject({ constraint: 'CK_solicitud_destino' });
  });

  it('arrendado: la consulta da 409; al volver a disponible se acepta', async () => {
    const local = await locales.crear(strip.id, { numero: '2', superficie: 40, renta: 15, moneda: Moneda.UF });
    await locales.cambiarEstado(local.id, EstadoLocal.ARRENDADO);
    await expect(locales.cambiarEstado(local.id, EstadoLocal.ARRENDADO)).rejects.toBeInstanceOf(ConflictException);
    await expect(consulta(local)).rejects.toBeInstanceOf(ConflictException);
    await locales.cambiarEstado(local.id, EstadoLocal.DISPONIBLE);
    await expect(consulta(local)).resolves.toBeDefined();
  });

  it('un local o un strip center con consultas no se borra (409, no 500); sin consultas sí', async () => {
    const local = await locales.crear(strip.id, { numero: '3', superficie: 40, renta: 15, moneda: Moneda.UF });
    await consulta(local);
    await expect(locales.eliminar(local.id)).rejects.toBeInstanceOf(ConflictException);
    const error = await proyectosServicio.eliminarProyecto(strip.id).catch((e: Error) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toContain('«3»');
    const libre = await locales.crear(strip.id, { numero: '4', superficie: 40, renta: 15, moneda: Moneda.UF });
    await expect(locales.eliminar(libre.id)).resolves.toBeUndefined();
  });

  it('supresión por correo de quien consultó un local', async () => {
    const local = await locales.crear(strip.id, { numero: '5', superficie: 40, renta: 15, moneda: Moneda.UF });
    await consulta(local, 'Local@Audit.cl');
    await expect(solicitudes.eliminarPorCorreo('LOCAL@AUDIT.CL')).resolves.toEqual({ eliminadas: 1 });
    expect(await ds.getRepository(Solicitud).countBy({ local: { id: local.id } })).toBe(0);
  });

  it('retención: eliminarVencidas borra la consulta vencida de un local y conserva la reciente', async () => {
    const local = await locales.crear(strip.id, { numero: '6', superficie: 40, renta: 15, moneda: Moneda.UF });
    const vieja = await consulta(local);
    const reciente = await consulta(local);
    await ds.query(`UPDATE solicitud SET creado_en = now() - interval '400 days' WHERE id = $1`, [vieja.id]);
    await solicitudes.eliminarVencidas();
    const quedan = (await ds.getRepository(Solicitud).findBy({ local: { id: local.id } })).map((s) => s.id);
    expect(quedan).toEqual([reciente.id]);
  });
});

describe('Borrado de solicitudes sin cascada (PostgreSQL real)', () => {
  const contarReservas = (modelo: ModeloCasa) =>
    ds.getRepository(Reserva).count({ where: { solicitud: { modeloCasa: { id: modelo.id } } } });

  it('borra en la misma transacción las reservas anuladas de la solicitud', async () => {
    const modelo = await crearModelo(2);
    const s = await crearSolicitud(modelo);
    const r = await reservar(s);
    await reservas.cambiarEstado(r.id, EstadoReserva.ANULADA);

    await solicitudes.eliminarSolicitud(s.id);
    expect(await ds.getRepository(Reserva).count({ where: { id: r.id } })).toBe(0);
  });

  it('la BD rechaza borrar una solicitud con reserva activa aunque alguien se salte el servicio', async () => {
    const modelo = await crearModelo(2);
    const s = await crearSolicitud(modelo);
    await reservar(s);

    await expect(ds.query('DELETE FROM solicitud WHERE id = $1', [s.id])).rejects.toMatchObject({ constraint: 'FK_reserva_solicitud' });
    await expect(solicitudes.eliminarSolicitud(s.id)).rejects.toBeInstanceOf(ConflictException);
    expect(await contarReservas(modelo)).toBe(1);
  });

  it('borrar y reservar la misma solicitud al mismo tiempo: gana uno solo y el contador de unidades nunca se descuadra', async () => {
    for (let i = 0; i < 20; i++) {
      const modelo = await crearModelo(3);
      const s = await crearSolicitud(modelo);
      const unidad = await primeraUnidad(modelo);
      const [borrado, reserva] = await Promise.allSettled([
        solicitudes.eliminarSolicitud(s.id),
        crearReserva(s, unidad),
      ]);

      expect([borrado, reserva].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      if (borrado.status === 'rejected') expect(borrado.reason).toBeInstanceOf(ConflictException);
      const reservadas = (await recargar(modelo.id)).unidadesReservadas;
      expect(reservadas).toBe(await contarReservas(modelo));
      expect(reservadas).toBe(reserva.status === 'fulfilled' ? 1 : 0);
    }
  });
});

describe('Eliminar proyecto (PostgreSQL real)', () => {
  it('una sola consulta nombra los modelos con solicitudes (sin repetir); sin solicitudes borra modelos y proyecto', async () => {
    const proyectos = ds.getRepository(Proyecto);
    const servicio = new ProyectoService(proyectos, ds.getRepository(Ciudad), ds.getRepository(NormativaProyecto), {} as never, {} as never);
    const ciudad = (await ds.getRepository(Ciudad).find({ take: 1 }))[0];
    const otro = await proyectos.save({ nombre: 'Proyecto a borrar', descripcion: 'x', ciudad });
    // Con unidades reales: la BD las borra en cascada con el modelo y con el proyecto.
    const libre = await crearModelo(2, otro);
    const conDos = await crearModelo(1, otro);
    const conUna = await crearModelo(1, otro);
    // Dos solicitudes en el mismo modelo: el nombre sale una sola vez (DISTINCT). La del otro proyecto no cuenta.
    await crearSolicitud(conDos);
    await crearSolicitud(conDos);
    await crearSolicitud(conUna);
    await crearSolicitud(await crearModelo(1));

    const error = await servicio.eliminarProyecto(otro.id).catch((e: Error) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toContain(`los modelos «${conDos.nombreModelo}», «${conUna.nombreModelo}» tienen solicitudes`);
    expect((error as Error).message).not.toContain(libre.nombreModelo);
    expect(await modelos.countBy({ proyecto: { id: otro.id } })).toBe(3);
    expect(await ds.getRepository(Unidad).countBy({ proyecto: { id: otro.id } })).toBe(4);

    await ds.query(`DELETE FROM solicitud WHERE id_modelo_casa IN ($1, $2)`, [conDos.id, conUna.id]);
    await expect(servicio.eliminarProyecto(otro.id)).resolves.toEqual({ nombre: 'Proyecto a borrar' });
    expect(await modelos.countBy({ proyecto: { id: otro.id } })).toBe(0);
    expect(await ds.getRepository(Unidad).countBy({ proyecto: { id: otro.id } })).toBe(0);
    expect(await proyectos.existsBy({ id: otro.id })).toBe(false);
  });

  it('un modelo con unidades: con solicitudes da 409 y conserva sus unidades; sin solicitudes se borra con ellas', async () => {
    const servicio = new ModeloCasaService(modelos, ds.getRepository(Proyecto), ds.getRepository(Caracteristica),
      ds.getRepository(GaleriaModeloCasa), ds.getRepository(NormativaProyecto), {} as never, unidadesServicio, new Logger());
    const modelo = await crearModelo(3);
    const s = await crearSolicitud(modelo);
    const cuenta = () => ds.getRepository(Unidad).countBy({ modeloCasa: { id: modelo.id } });

    await expect(servicio.eliminarModeloCasa(modelo.id)).rejects.toBeInstanceOf(ConflictException);
    expect(await cuenta()).toBe(3);

    await ds.query(`DELETE FROM solicitud WHERE id = $1`, [s.id]);
    await expect(servicio.eliminarModeloCasa(modelo.id)).resolves.toEqual({ nombre: modelo.nombreModelo });
    expect(await modelos.existsBy({ id: modelo.id })).toBe(false);
    expect(await cuenta()).toBe(0);
  });
});

describe('Sesiones cerradas (PostgreSQL real)', () => {
  it('la limpieza borra solo los tokens que ya vencieron', async () => {
    const auth = new AuthService({} as UsuarioService, new JwtService({ secret: 'x' }), ds.getRepository(SesionCerrada),
      ds.getRepository(Usuario), {} as RolService, {} as CorreoService, new ConfigService({}));
    const vencida = '44444444-4444-4444-8444-444444444444';
    const vigente = '55555555-5555-4555-8555-555555555555';
    await ds.getRepository(SesionCerrada).save([
      { jti: vencida, venceEn: new Date(Date.now() - 60_000) },
      { jti: vigente, venceEn: new Date(Date.now() + 60_000) },
    ]);

    expect(await auth.limpiarSesionesCerradas()).toBe(1);
    expect((await ds.getRepository(SesionCerrada).find()).map((s) => s.jti)).toEqual([vigente]);
  });
});

describe('Registro de propietarios (PostgreSQL real)', () => {
  const correo = { enviarDesdeWeb: jest.fn() };
  let auth: AuthService;
  const usuariosRepo = () => ds.getRepository(Usuario);
  const datos = (cambios: Partial<{ correo: string; rut: string; contrasena: string; nombre: string }> = {}) => ({
    nombre: 'Ana', correo: 'ana@audit.cl', contrasena: 'Inmocap2026x', rut: '11111111-1', celular: '+56912345678', aceptaPrivacidad: true, ...cambios,
  });
  // Token del último enlace enviado.
  const ultimoToken = () => /token=([0-9a-f]{64})/.exec(correo.enviarDesdeWeb.mock.calls.at(-1)[2])![1];

  beforeAll(() => {
    const roles = new RolService(ds.getRepository(Rol));
    const usuarioService = new UsuarioService(usuariosRepo(), roles, {} as S3Service);
    auth = new AuthService(usuarioService, new JwtService({ secret: 'x' }), ds.getRepository(SesionCerrada),
      usuariosRepo(), roles, correo as unknown as CorreoService, new ConfigService({ URL_SITIO: 'https://inmocap.cl' }));
  });
  const borrarPropietarios = () => ds.query(`DELETE FROM usuario WHERE consentimiento_en IS NOT NULL`);
  beforeEach(async () => {
    correo.enviarDesdeWeb.mockReset();
    await borrarPropietarios();
  });
  // Las pruebas de migraciones de más abajo revierten Arriendo, que se niega si quedan propietarios.
  afterAll(borrarPropietarios);

  it('5 registros simultáneos del mismo correo (con otras mayúsculas): ninguno falla y queda una sola cuenta', async () => {
    const resultados = await Promise.allSettled(['ana@audit.cl', 'ANA@audit.cl', 'Ana@Audit.cl', 'ana@AUDIT.cl', 'aNa@audit.cl']
      // RegistroDto deja el correo en minúsculas antes de llegar al servicio.
      .map((c) => auth.registrarPropietario(datos({ correo: c.toLowerCase() }))));
    expect(resultados.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await usuariosRepo().countBy({ rut: '11111111-1' })).toBe(1);
  });

  it('dos correos distintos con el mismo RUT a la vez: una sola cuenta, sin errores', async () => {
    const resultados = await Promise.allSettled([auth.registrarPropietario(datos()), auth.registrarPropietario(datos({ correo: 'otra@audit.cl' }))]);
    expect(resultados.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await usuariosRepo().countBy({ rut: '11111111-1' })).toBe(1);
  });

  it('confirmar exige token y contraseña, sirve una sola vez, y las respuestas nunca traen el token', async () => {
    await auth.registrarPropietario(datos());
    const token = ultimoToken();
    const guardado = await usuariosRepo().findOneByOrFail({ correo: 'ana@audit.cl' });
    expect(guardado.tokenConfirmacion).toBeUndefined();
    expect(guardado.tokenConfirmacionVence).toBeUndefined();
    expect(guardado.correoConfirmadoEn).toBeNull();
    expect(guardado.rol.nombre).toBe('PROPIETARIO');

    await expect(auth.confirmarCorreo({ token, contrasena: 'OtraClave2026' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(auth.confirmarCorreo({ token, contrasena: 'Inmocap2026x' })).resolves.toBeUndefined();
    await expect(auth.confirmarCorreo({ token, contrasena: 'Inmocap2026x' })).rejects.toBeInstanceOf(BadRequestException);
    const [fila] = await ds.query(`SELECT correo_confirmado_en, token_confirmacion FROM usuario WHERE correo = 'ana@audit.cl'`);
    expect(fila.correo_confirmado_en).not.toBeNull();
    expect(fila.token_confirmacion).toBeNull();
    await expect(auth.loginUsuario({ correo: 'ana@audit.cl', contrasena: 'Inmocap2026x' })).resolves.toHaveProperty('access_token');
  });

  it('un tercero que re-registra el correo antes de que la dueña confirme no se queda con la cuenta', async () => {
    await auth.registrarPropietario(datos());
    const tokenDuena = ultimoToken();
    await auth.registrarPropietario(datos({ contrasena: 'Atacante2026x', nombre: 'Malo' }));
    const tokenNuevo = ultimoToken();
    // El enlace anterior ya no sirve; el nuevo llega al correo de la dueña, que no conoce la contraseña del tercero.
    await expect(auth.confirmarCorreo({ token: tokenDuena, contrasena: 'Inmocap2026x' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(auth.confirmarCorreo({ token: tokenNuevo, contrasena: 'Inmocap2026x' })).rejects.toBeInstanceOf(BadRequestException);
    expect((await usuariosRepo().findOneByOrFail({ correo: 'ana@audit.cl' })).correoConfirmadoEn).toBeNull();
    // Si vuelve a registrarse ella, su contraseña reemplaza la del tercero.
    await auth.registrarPropietario(datos());
    await expect(auth.confirmarCorreo({ token: ultimoToken(), contrasena: 'Inmocap2026x' })).resolves.toBeUndefined();
  });

  it('un correo ya confirmado no cambia de contraseña al registrarse de nuevo', async () => {
    await auth.registrarPropietario(datos());
    await auth.confirmarCorreo({ token: ultimoToken(), contrasena: 'Inmocap2026x' });
    await auth.registrarPropietario(datos({ contrasena: 'Atacante2026x' }));
    await expect(auth.loginUsuario({ correo: 'ana@audit.cl', contrasena: 'Atacante2026x' }, '9.9.9.9')).rejects.toMatchObject({ status: 401 });
    await expect(auth.loginUsuario({ correo: 'ana@audit.cl', contrasena: 'Inmocap2026x' })).resolves.toHaveProperty('access_token');
  });

  it('la limpieza borra solo las cuentas sin confirmar de hace más de 7 días', async () => {
    await auth.registrarPropietario(datos());
    await auth.registrarPropietario(datos({ correo: 'reciente@audit.cl', rut: '22222222-2' }));
    await ds.query(`UPDATE usuario SET consentimiento_en = now() - interval '8 days' WHERE correo = 'ana@audit.cl'`);
    expect(await auth.borrarSinConfirmar()).toBe(1);
    expect((await usuariosRepo().find({ where: { correo: 'reciente@audit.cl' } }))).toHaveLength(1);
  });
});

// Deshace las migraciones más nuevas, una por una, hasta revertir `nombre` incluida.
// Así el test no se rompe cada vez que se agrega una migración al final.
async function deshacerHasta(nombre: string) {
  let ultima: string;
  do {
    ultima = (await ds.query(`SELECT name FROM migrations ORDER BY id DESC LIMIT 1`))[0].name;
    await ds.undoLastMigration();
  } while (ultima !== nombre);
}

// quote_ident porque los nombres tienen mayúsculas; sin comillas Postgres los buscaría en minúsculas.
const existeIndice = async (nombre: string) => (await ds.query(`SELECT to_regclass(quote_ident($1)) AS t`, [nombre]))[0].t !== null;

describe('Nombres únicos sin distinguir mayúsculas (PostgreSQL real)', () => {
  const duplicado = (indice: string) => expect.objectContaining({ code: '23505', constraint: indice });

  it('característica y modelo: la BD rechaza el mismo nombre con otras mayúsculas', async () => {
    const caracteristicas = ds.getRepository(Caracteristica);
    await caracteristicas.save({ nombre: 'Piscina' });
    await expect(caracteristicas.save({ nombre: 'PISCINA' })).rejects.toEqual(duplicado('UQ_caracteristica_nombre_lower'));

    const [a, b] = [await crearModelo(1), await crearModelo(1)];
    await expect(ds.query(`UPDATE modelo_casa SET nombre_modelo = UPPER($1) WHERE id = $2`, [a.nombreModelo, b.id]))
      .rejects.toEqual(duplicado('UQ_modelo_casa_nombre_lower'));
  });

  it('usuario: el login encuentra la cuenta con otras mayúsculas y la BD rechaza el correo repetido', async () => {
    const rol = await ds.getRepository(Rol).save({ nombre: 'ADMIN' });
    const repo = ds.getRepository(Usuario);
    await repo.save({ correo: 'Maria@Audit.cl', contrasena: 'hash', nombre: 'María', rol });
    const usuarios = new UsuarioService(repo, {} as never, {} as never);

    expect(await usuarios.usuarioPorCorreo('maria@AUDIT.CL')).toMatchObject({ correo: 'Maria@Audit.cl' });
    await expect(repo.save({ correo: 'MARIA@audit.cl', contrasena: 'hash', nombre: 'Otra', rol }))
      .rejects.toEqual(duplicado('UQ_usuario_correo_lower'));
  });

  it('la migración no se aplica si ya hay repetidos: avisa cuál tabla revisar y no deja índices a medias', async () => {
    await deshacerHasta('NombresUnicos1794500000000');
    expect(await existeIndice('UQ_usuario_correo_lower')).toBe(false);
    await ds.getRepository(Caracteristica).save({ nombre: 'quincho' });
    await ds.getRepository(Caracteristica).save({ nombre: 'QUINCHO' });

    await expect(ds.runMigrations()).rejects.toThrow(/caracteristica\.nombre tiene 1 valor\(es\) repetido\(s\)/);
    // La migración corre en una transacción: tampoco quedó el índice de usuario.
    expect(await existeIndice('UQ_usuario_correo_lower')).toBe(false);

    await ds.query(`DELETE FROM caracteristica WHERE nombre = 'QUINCHO'`);
    await ds.runMigrations();
    for (const indice of ['UQ_usuario_correo_lower', 'UQ_modelo_casa_nombre_lower', 'UQ_caracteristica_nombre_lower']) {
      expect(await existeIndice(indice)).toBe(true);
    }
  });
});

describe('Migraciones nuevas (PostgreSQL real)', () => {
  const reglaFk = async () => (await ds.query(
    `SELECT delete_rule FROM information_schema.referential_constraints WHERE constraint_name = 'FK_reserva_solicitud'`))[0]?.delete_rule;

  it('ReservaSinCascada y SesionesCerradas se revierten y se vuelven a aplicar', async () => {
    expect(await reglaFk()).toBe('NO ACTION');
    await deshacerHasta('ReservaSinCascada1794300000000');
    expect(await reglaFk()).toBe('CASCADE');
    await deshacerHasta('SesionesCerradas1794200000000');
    expect((await ds.query(`SELECT to_regclass('sesion_cerrada') AS t`))[0].t).toBeNull();

    await ds.runMigrations();
    expect(await reglaFk()).toBe('NO ACTION');
    expect((await ds.query(`SELECT to_regclass('sesion_cerrada') AS t`))[0].t).toBe('sesion_cerrada');
  });
});

describe('Unidades individuales (PostgreSQL real)', () => {
  const existeTabla = async (nombre: string) => (await ds.query(`SELECT to_regclass($1) AS t`, [nombre]))[0].t !== null;

  it('migración UnidadesIndividuales: numera por proyecto, asigna reservas activas y revierte', async () => {
    // Modelos y solicitudes se crean con el esquema actual: las entidades ya conocen columnas que la migración anterior no tiene.
    // Un proyecto aparte con dos modelos creados en orden: 3 unidades y 2 unidades.
    const otro = await ds.getRepository(Proyecto).save({ nombre: 'Proyecto unidades', descripcion: 'x', ciudad: proyecto.ciudad });
    const crear = (unidades: number) => modelos.save(modelos.create({
      nombreModelo: `Unidades ${++n}`, tipoOperacion: 'VENTA', dormitorios: 3, banos: 2, superficieConstruida: 80,
      superficieTerreno: 150, precio: 3000, moneda: 'UF', imgPrincipal: 'https://ejemplo/img.png', unidades, proyecto: otro,
    }));
    const primero = await crear(3);
    const segundo = await crear(2);
    const solicitudes3 = [await crearSolicitud(segundo), await crearSolicitud(segundo), await crearSolicitud(primero)];

    await deshacerHasta('UnidadesIndividuales1795000000000');
    expect(await existeTabla('unidad')).toBe(false);

    const insertarReserva = async (solicitud: Solicitud, estado: string, lote: string | null = null) => {
      const id = (await ds.query(
        `INSERT INTO reserva (rut, lote, estado, id_solicitud) VALUES ('12345678-5', $1, $2, $3) RETURNING id`,
        [lote, estado, solicitud.id]))[0].id as string;
      return { id, solicitud: solicitud.id };
    };
    const { id: activa } = await insertarReserva(solicitudes3[0], 'RESERVADA');
    const { id: anulada } = await insertarReserva(solicitudes3[1], 'ANULADA', '9');
    const conLote = await insertarReserva(solicitudes3[2], 'RESERVADA', '15');

    await ds.runMigrations();

    const numeros = await ds.query(
      `SELECT u.numero, m.nombre_modelo FROM unidad u JOIN modelo_casa m ON m.id = u.id_modelo_casa WHERE u.id_proyecto = $1 ORDER BY u.numero::int`, [otro.id]);
    expect(numeros.map((u: any) => u.numero)).toEqual(['1', '2', '3', '4', '5']);
    expect(numeros.map((u: any) => u.nombre_modelo)).toEqual(Array(3).fill(primero.nombreModelo).concat(Array(2).fill(segundo.nombreModelo)));

    const numeroDe = async (id: string) => (await ds.query(
      `SELECT u.numero FROM reserva r LEFT JOIN unidad u ON u.id = r.id_unidad WHERE r.id = $1`, [id]))[0].numero;
    expect(await numeroDe(activa)).toBe('4');
    expect(await numeroDe(anulada)).toBeNull();

    // El lote que anotó el ejecutivo no se pierde: queda como nota. Sin lote o anulada, no hay nota.
    // Las reservas de otras pruebas también quedan con su lote al deshacer la migración: solo se miran las de esta.
    const propias = [conLote.solicitud, ...await ds.query(`SELECT id_solicitud FROM reserva WHERE id IN ($1, $2)`, [activa, anulada]).then((f: any[]) => f.map((x) => x.id_solicitud))];
    const notas = await ds.query(`SELECT texto, id_usuario, id_solicitud FROM nota_solicitud WHERE id_solicitud = ANY($1)`, [propias]);
    expect(notas).toEqual([{ texto: 'Lote anotado antes del plano: 15. Unidad asignada: 1. Revisar y renumerar si no coinciden.', id_usuario: null, id_solicitud: conLote.solicitud }]);

    // La BD impide una segunda reserva activa sobre la misma unidad.
    const idUnidad = (await ds.query(`SELECT id_unidad FROM reserva WHERE id = $1`, [activa]))[0].id_unidad;
    await expect(ds.query(
      `INSERT INTO reserva (rut, estado, id_solicitud, id_unidad) VALUES ('12345678-5', 'RESERVADA', $1, $2)`,
      [(await crearSolicitud(segundo)).id, idUnidad])).rejects.toMatchObject({ code: '23505', constraint: 'UQ_reserva_unidad_activa' });

    await deshacerHasta('UnidadesIndividuales1795000000000');
    expect((await ds.query(`SELECT lote FROM reserva WHERE id = $1`, [activa]))[0].lote).toBe('4');
    expect(await existeTabla('unidad')).toBe(false);

    await ds.runMigrations();
    expect(await existeTabla('unidad')).toBe(true);
    expect((await ds.query(`SELECT count(*)::int AS total FROM unidad WHERE id_proyecto = $1`, [otro.id]))[0].total).toBe(5);
  });

  it('migración UnidadesIndividuales: si un modelo tiene más reservas activas que unidades, falla sin dejar nada a medias', async () => {
    const otro = await ds.getRepository(Proyecto).save({ nombre: 'Proyecto sobrecupo', descripcion: 'x', ciudad: proyecto.ciudad });
    const modelo = await modelos.save(modelos.create({
      nombreModelo: `Sobrecupo ${++n}`, tipoOperacion: 'VENTA', dormitorios: 3, banos: 2, superficieConstruida: 80,
      superficieTerreno: 150, precio: 3000, moneda: 'UF', imgPrincipal: 'https://ejemplo/img.png', unidades: 1, proyecto: otro,
    }));
    const solicitudesDe = [await crearSolicitud(modelo), await crearSolicitud(modelo)];
    await deshacerHasta('UnidadesIndividuales1795000000000');
    const ids: string[] = [];
    for (const solicitud of solicitudesDe) {
      ids.push((await ds.query(`INSERT INTO reserva (rut, lote, estado, id_solicitud) VALUES ('12345678-5', NULL, 'RESERVADA', $1) RETURNING id`,
        [solicitud.id]))[0].id);
    }

    await expect(ds.runMigrations()).rejects.toThrow(/1 reserva\(s\) activa\(s\) quedaron sin unidad/);
    expect(await existeTabla('unidad')).toBe(false);

    await ds.query(`UPDATE reserva SET estado = 'ANULADA' WHERE id = $1`, [ids[1]]);
    await ds.runMigrations();
    expect(await existeTabla('unidad')).toBe(true);
  });
});

describe('Arriendo de unidades (PostgreSQL real)', () => {
  const existeColumna = async (tabla: string, columna: string) => (await ds.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`, [tabla, columna])).length > 0;

  it('migración ArriendoUnidades: agrega columnas, estados y revierte', async () => {
    const modelo = await crearModelo(2);
    const [u1, u2] = await ds.getRepository(Unidad).find({ where: { modeloCasa: { id: modelo.id } }, order: { numero: 'ASC' } });
    const solicitud = await crearSolicitud(modelo);
    const reserva = (await ds.query(
      `INSERT INTO reserva (rut, estado, id_solicitud, id_unidad) VALUES ('12345678-5', 'VENDIDA', $1, $2) RETURNING id`, [solicitud.id, u1.id]))[0].id;

    // Después de up: los estados nuevos se aceptan.
    await ds.query(`UPDATE reserva SET estado = 'DEVUELTA' WHERE id = $1`, [reserva]);
    await ds.query(`UPDATE solicitud SET motivo_descarte = 'DEVUELTA', descartado_en = now() WHERE id = $1`, [solicitud.id]);
    expect((await ds.query(`SELECT estado FROM reserva WHERE id = $1`, [reserva]))[0].estado).toBe('DEVUELTA');
    // La unidad devuelta se vuelve a vender: hay otra reserva activa sobre la misma unidad.
    const nueva = (await ds.query(
      `INSERT INTO reserva (rut, estado, id_solicitud, id_unidad) VALUES ('12345678-5', 'VENDIDA', $1, $2) RETURNING id`, [(await crearSolicitud(modelo)).id, u1.id]))[0].id;

    const restriccion = (nombre: string) => expect.objectContaining({ code: '23514', constraint: nombre });
    await expect(ds.query(`UPDATE unidad SET arriendo = 'DISPONIBLE' WHERE id = $1`, [u2.id])).rejects.toEqual(restriccion('CK_unidad_arriendo'));
    await expect(ds.query(`UPDATE unidad SET arriendo = 'DISPONIBLE', renta = 0 WHERE id = $1`, [u2.id])).rejects.toEqual(restriccion('CK_unidad_arriendo'));
    await expect(ds.query(`UPDATE unidad SET arriendo = 'OTRO', renta = 100 WHERE id = $1`, [u2.id])).rejects.toEqual(restriccion('CK_unidad_arriendo_estado'));
    await ds.query(`UPDATE unidad SET arriendo = 'DISPONIBLE', renta = 350000 WHERE id = $1`, [u2.id]);
    await expect(ds.query(`UPDATE modelo_casa SET unidades_arriendo = -1 WHERE id = $1`, [modelo.id])).rejects.toEqual(restriccion('CK_modelo_unidades_arriendo'));
    expect((await ds.query(`SELECT count(*)::int AS total FROM modelo_casa WHERE unidades_arriendo <> 0`))[0].total).toBe(0);

    await deshacerHasta('ArriendoUnidades1795100000000');
    expect(await existeColumna('unidad', 'arriendo')).toBe(false);
    expect(await existeColumna('unidad', 'renta')).toBe(false);
    expect(await existeColumna('modelo_casa', 'unidades_arriendo')).toBe(false);
    expect(await existeColumna('solicitud', 'id_unidad')).toBe(false);
    // La devuelta pasa a ANULADA (la unidad queda libre y los contadores cuadran); la reserva nueva queda intacta.
    expect((await ds.query(`SELECT estado FROM reserva WHERE id = $1`, [reserva]))[0].estado).toBe('ANULADA');
    expect((await ds.query(`SELECT estado FROM reserva WHERE id = $1`, [nueva]))[0].estado).toBe('VENDIDA');
    expect((await ds.query(`SELECT motivo_descarte, motivo_descarte_detalle FROM solicitud WHERE id = $1`, [solicitud.id]))[0])
      .toEqual({ motivo_descarte: 'OTRO', motivo_descarte_detalle: 'Devuelta por no pago' });

    await ds.runMigrations();
    expect(await existeColumna('unidad', 'renta')).toBe(true);
    expect(await existeColumna('solicitud', 'id_unidad')).toBe(true);
  });

  it('búsqueda "Arrendar" y casas públicas con SQL real: modelos de venta con una casa DISPONIBLE, por renta y sin las ARRENDADA', async () => {
    const propio = await ds.getRepository(Proyecto).save({ nombre: 'Arriendo búsqueda', descripcion: 'x', ciudad: proyecto.ciudad });
    const servicio = new ModeloCasaService(modelos, ds.getRepository(Proyecto), ds.getRepository(Caracteristica),
      ds.getRepository(GaleriaModeloCasa), ds.getRepository(NormativaProyecto), {} as never, unidadesServicio, new Logger());
    const venta = await crearModelo(3, propio);
    const sinArriendo = await crearModelo(1, propio);
    const soloArriendo = await modelos.save(modelos.create({
      nombreModelo: `Audit ${++n}`, tipoOperacion: 'ARRIENDO', dormitorios: 2, banos: 1, superficieConstruida: 60,
      precio: 600000, moneda: 'CLP', imgPrincipal: 'https://ejemplo/img.png', unidades: 1, proyecto: propio,
    }));
    const [u1, u2] = await ds.getRepository(Unidad).find({ where: { modeloCasa: { id: venta.id } }, order: { numero: 'ASC' } });
    await unidadesServicio.fijarArriendo(u1.id, 450000);
    await unidadesServicio.fijarArriendo(u2.id, 300000);
    await unidadesServicio.cambiarEstadoArriendo(u2.id, 'ARRENDADA');

    const buscar = async (filtros: object) => (await servicio.mostrarModelosCasa({ id_proyecto: propio.id, ...filtros })).map((m) => m.id);
    const arrendar = { tipoOperacion: TipoOperacion.ARRIENDO };
    expect(new Set(await buscar(arrendar))).toEqual(new Set([venta.id, soloArriendo.id]));
    // La renta de la casa ARRENDADA (300000) no cuenta: solo la de la DISPONIBLE (450000).
    expect(await buscar({ ...arrendar, precioMax: 500000 })).toEqual([venta.id]);
    expect(await buscar({ ...arrendar, precioMax: 400000 })).toEqual([]);
    expect(await buscar({ ...arrendar, precioMin: 460000 })).toEqual([soloArriendo.id]);
    expect(await buscar({ ...arrendar, moneda: Moneda.UF })).toEqual([]);
    expect(new Set(await buscar({ ...arrendar, moneda: Moneda.CLP }))).toEqual(new Set([venta.id, soloArriendo.id]));
    expect(await buscar({ ...arrendar, orden: 'precio_asc' })).toEqual([venta.id, soloArriendo.id]);
    expect(await buscar({ ...arrendar, orden: 'precio_desc' })).toEqual([soloArriendo.id, venta.id]);
    expect(new Set(await buscar({ tipoOperacion: TipoOperacion.VENTA }))).toEqual(new Set([venta.id, sinArriendo.id]));

    const publico = await servicio.obtenerModeloByID(venta.id);
    expect(publico.arriendos).toEqual([{ id: u1.id, numero: u1.numero, renta: 450000 }]);
    const lista = await servicio.mostrarModelosCasa({ id_proyecto: propio.id });
    expect(Object.fromEntries(lista.map((m) => [m.id, m.arriendos.length]))).toEqual({ [venta.id]: 1, [sinArriendo.id]: 0, [soloArriendo.id]: 0 });
  });
});

describe('Arriendo y devolución simultáneos (PostgreSQL real)', () => {
  const unidadesDe = (modelo: ModeloCasa) =>
    ds.getRepository(Unidad).find({ where: { modeloCasa: { id: modelo.id } }, order: { numero: 'ASC' } });
  const rechazos = (resultados: PromiseSettledResult<unknown>[]) =>
    resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

  // Las notas de la devolución guardan al usuario con una llave foránea: tiene que existir de verdad.
  async function asegurarUsuario() {
    if (await ds.getRepository(Usuario).existsBy({ id: ID_USUARIO })) return;
    const rol = (await ds.getRepository(Rol).findOneBy({ nombre: 'ADMIN' })) ?? await ds.getRepository(Rol).save({ nombre: 'ADMIN' });
    await ds.getRepository(Usuario).save({ id: ID_USUARIO, correo: 'admin@audit.cl', contrasena: 'hash', nombre: 'Ada', rol });
  }

  it('2 "marcar arrendada" simultáneos sobre la misma casa: 1 gana y el otro 409; la casa queda ARRENDADA y unidades_arriendo sigue en 1', async () => {
    const modelo = await crearModelo(2);
    const [u1] = await unidadesDe(modelo);
    await unidadesServicio.fijarArriendo(u1.id, 450000);

    const resultados = await Promise.allSettled([
      unidadesServicio.cambiarEstadoArriendo(u1.id, 'ARRENDADA'),
      unidadesServicio.cambiarEstadoArriendo(u1.id, 'ARRENDADA'),
    ]);

    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const malos = rechazos(resultados);
    expect(malos).toHaveLength(1);
    expect(malos[0].reason).toBeInstanceOf(ConflictException);
    expect(malos[0].reason.message).toBe('La casa ya está arrendada');
    expect((await ds.query(`SELECT arriendo, renta FROM unidad WHERE id = $1`, [u1.id]))[0]).toEqual({ arriendo: 'ARRENDADA', renta: 450000 });
    expect((await recargar(modelo.id)).unidadesArriendo).toBe(1);
  });

  it('reservar y poner en arriendo la misma casa a la vez: en cada casa gana una sola operación y los contadores cuadran', async () => {
    // 7 casas y se compite por las primeras 6: la séptima queda libre y el estado final no depende de quién gane.
    const modelo = await crearModelo(7);
    const casas = (await unidadesDe(modelo)).slice(0, 6);
    const sols = await Promise.all(casas.map(() => crearSolicitud(modelo)));

    // Todo en un solo allSettled: por casa, una reserva y un "poner en arriendo" compitiendo en el mismo modelo.
    const resultados = await Promise.allSettled(casas.flatMap((u, i) => [
      crearReserva(sols[i], u),
      unidadesServicio.fijarArriendo(u.id, 400000 + i),
    ]));

    let reservadas = 0;
    let enArriendo = 0;
    for (const [i, u] of casas.entries()) {
      const [reserva, arriendo] = [resultados[2 * i], resultados[2 * i + 1]];
      const fila = (await ds.query(`SELECT arriendo FROM unidad WHERE id = $1`, [u.id]))[0];
      const activas = await ds.getRepository(Reserva).countBy({ unidad: { id: u.id }, estado: EstadoReserva.RESERVADA });
      // Exactamente una de las dos operaciones gana, y la BD lo refleja.
      expect([reserva.status, arriendo.status].filter((s) => s === 'fulfilled')).toHaveLength(1);
      if (reserva.status === 'fulfilled') {
        reservadas++;
        expect(fila.arriendo).toBeNull();
        expect(activas).toBe(1);
        const motivo = (arriendo as PromiseRejectedResult).reason;
        expect(motivo).toBeInstanceOf(ConflictException);
        expect(motivo.message).toBe('Esa casa está reservada o vendida');
      } else {
        enArriendo++;
        expect(fila.arriendo).toBe('DISPONIBLE');
        expect(activas).toBe(0);
        expect(reserva.reason).toBeInstanceOf(ConflictException);
        expect(reserva.reason.message).toBe('Esa casa está en arriendo');
      }
    }
    expect(reservadas + enArriendo).toBe(6);
    const m = await recargar(modelo.id);
    expect(m.unidadesReservadas).toBe(reservadas);
    expect(m.unidadesArriendo).toBe(enArriendo);
    expect(m.unidadesVendidas).toBe(0);
    expect(m.unidades).toBe(7);
    expect(await ds.getRepository(Reserva).countBy({ unidad: { modeloCasa: { id: modelo.id } } })).toBe(reservadas);
    // Con casas aún libres para la venta o el arriendo disponible, el modelo sigue DISPONIBLE.
    expect(m.estado).toBe('DISPONIBLE');
  });

  it('3 "devolver" simultáneos sobre la misma venta: 1 gana, unidades_vendidas baja 1 y queda una sola nota', async () => {
    await asegurarUsuario();
    const modelo = await crearModelo(3);
    const sols = [await crearSolicitud(modelo), await crearSolicitud(modelo)];
    // De una en una: `reservar` elige la primera unidad libre y en paralelo elegiría la misma.
    const ventas: Reserva[] = [];
    for (const s of sols) {
      const r = await reservar(s);
      await reservas.cambiarEstado(r.id, EstadoReserva.VENDIDA);
      ventas.push(r);
    }
    const [vendida, otra] = ventas;
    expect((await recargar(modelo.id)).unidadesVendidas).toBe(2);
    const unidadVendida = (await ds.query(`SELECT u.id, u.numero FROM reserva r JOIN unidad u ON u.id = r.id_unidad WHERE r.id = $1`, [vendida.id]))[0];

    const resultados = await Promise.allSettled(Array.from({ length: 3 }, () => reservas.devolver(vendida.id, ID_USUARIO)));

    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const malos = rechazos(resultados);
    expect(malos).toHaveLength(2);
    malos.forEach((r) => {
      expect(r.reason).toBeInstanceOf(ConflictException);
      expect(r.reason.message).toBe('Solo una venta se puede marcar devuelta');
    });
    // Bajó una sola vez (2 -> 1); la otra venta sigue intacta y la casa devuelta queda libre.
    const m = await recargar(modelo.id);
    expect(m.unidadesVendidas).toBe(1);
    expect(m.unidadesReservadas).toBe(0);
    expect(m.estado).toBe('DISPONIBLE');
    expect((await ds.query(`SELECT estado FROM reserva WHERE id = $1`, [vendida.id]))[0].estado).toBe('DEVUELTA');
    expect((await ds.query(`SELECT estado FROM reserva WHERE id = $1`, [otra.id]))[0].estado).toBe('VENDIDA');
    expect((await unidadesServicio.listarDeModelo(modelo.id)).find((u) => u.id === unidadVendida.id)?.estado).toBe('LIBRE');
    expect((await ds.query(`SELECT motivo_descarte FROM solicitud WHERE id = $1`, [sols[0].id]))[0].motivo_descarte).toBe('DEVUELTA');
    const notas = await ds.getRepository(NotaSolicitud).find({ where: { solicitud: { id: sols[0].id } } });
    expect(notas.map((x) => x.texto)).toEqual([`Casa ${unidadVendida.numero} devuelta por no pago`]);
  });
});

describe('Búsqueda "Arrendar" con filtros combinados (PostgreSQL real)', () => {
  it('ciudad, dormitorios y precioMax se combinan con el OR de los modelos de venta con casas en arriendo', async () => {
    const region = proyecto.ciudad.region;
    const ciudades = ds.getRepository(Ciudad);
    const [ciudadA, ciudadB] = [await ciudades.save({ nombre: 'Arriendo A', region }), await ciudades.save({ nombre: 'Arriendo B', region })];
    const [proyectoA, proyectoB] = await Promise.all([ciudadA, ciudadB].map((ciudad) =>
      ds.getRepository(Proyecto).save({ nombre: `Arriendo ${ciudad.nombre}`, descripcion: 'x', ciudad })));
    const servicio = new ModeloCasaService(modelos, ds.getRepository(Proyecto), ds.getRepository(Caracteristica),
      ds.getRepository(GaleriaModeloCasa), ds.getRepository(NormativaProyecto), {} as never, unidadesServicio, new Logger());

    // Ciudad A: una venta de 3 dormitorios (renta 450000), una de 2 (renta 380000) y un modelo solo de arriendo (3 dormitorios, 600000).
    const venta3 = await crearModelo(1, proyectoA);
    const venta2 = await crearModelo(1, proyectoA);
    await modelos.update(venta2.id, { dormitorios: 2 });
    const soloArriendo = await modelos.save(modelos.create({
      nombreModelo: `Audit ${++n}`, tipoOperacion: 'ARRIENDO', dormitorios: 3, banos: 1, superficieConstruida: 60,
      precio: 600000, moneda: 'CLP', imgPrincipal: 'https://ejemplo/img.png', unidades: 1, proyecto: proyectoA,
    }));
    // Ciudad B: una venta de 3 dormitorios con renta 450000 que no debe aparecer en las búsquedas de A.
    const ventaB = await crearModelo(1, proyectoB);
    await unidadesServicio.fijarArriendo((await primeraUnidad(venta3)).id, 450000);
    await unidadesServicio.fijarArriendo((await primeraUnidad(venta2)).id, 380000);
    await unidadesServicio.fijarArriendo((await primeraUnidad(ventaB)).id, 450000);

    const buscar = async (filtros: object) => new Set((await servicio.mostrarModelosCasa({ tipoOperacion: TipoOperacion.ARRIENDO, ...filtros })).map((m) => m.id));
    const A = { id_ciudad: ciudadA.id };
    expect(await buscar(A)).toEqual(new Set([venta3.id, venta2.id, soloArriendo.id]));
    expect(await buscar({ ...A, precioMax: 500000 })).toEqual(new Set([venta3.id, venta2.id]));
    expect(await buscar({ ...A, precioMax: 400000 })).toEqual(new Set([venta2.id]));
    expect(await buscar({ ...A, dormitorios: 3 })).toEqual(new Set([venta3.id, soloArriendo.id]));
    expect(await buscar({ ...A, dormitorios: 3, precioMax: 500000 })).toEqual(new Set([venta3.id]));
    expect(await buscar({ ...A, dormitorios: 3, precioMax: 400000 })).toEqual(new Set());
    expect(await buscar({ ...A, dormitorios: 2, precioMin: 400000, precioMax: 500000 })).toEqual(new Set([venta3.id]));
    expect(await buscar({ id_ciudad: ciudadB.id, dormitorios: 3, precioMax: 500000 })).toEqual(new Set([ventaB.id]));
    expect(await buscar({ id_ciudad: ciudadB.id, precioMax: 400000 })).toEqual(new Set());
  });
});
