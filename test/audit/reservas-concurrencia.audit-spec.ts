// Pruebas de reservas y retención contra PostgreSQL real, sin mocks.
// Requiere una BD desechable (AUDIT_DB_*) y se ejecuta con test/audit/jest-audit.json.
import { DataSource, Repository } from 'typeorm';
import { BadRequestException, ConflictException } from '@nestjs/common';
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
import { LocalService } from '../../src/modules/proyecto/local.service';
import { EstadoLocal } from '../../src/modules/proyecto/proyecto.enum';
import { Moneda } from '../../src/modules/modeloCasa/modelo-casa.enum';

const env = process.env;
let ds: DataSource;
let reservas: ReservaService;
let solicitudes: SolicitudService;
let modelos: Repository<ModeloCasa>;
let proyecto: Proyecto;
let n = 0;

async function crearModelo(unidades: number): Promise<ModeloCasa> {
  return modelos.save(modelos.create({
    nombreModelo: `Audit ${++n}`, tipoOperacion: 'VENTA', dormitorios: 3, banos: 2,
    superficieConstruida: 80, superficieTerreno: 150, precio: 3000, moneda: 'UF',
    imgPrincipal: 'https://ejemplo/img.png', unidades, proyecto,
  }));
}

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
      Caracteristica, Solicitud, NotaSolicitud, Cotizacion, Reserva, Auditoria, SesionCerrada, Local],
    migrations: migraciones, dropSchema: true, extra: { max: 20 },
  });
  await ds.initialize();
  await ds.runMigrations();

  const region = await ds.getRepository(Region).save({ nombre: 'Maule' });
  const ciudad = await ds.getRepository(Ciudad).save({ nombre: 'Curicó', region });
  proyecto = await ds.getRepository(Proyecto).save({ nombre: 'Proyecto auditoría', descripcion: 'x', ciudad });
  modelos = ds.getRepository(ModeloCasa);

  reservas = new ReservaService(ds);
  const auditoria = new AuditoriaService(ds.getRepository(Auditoria), ds.getRepository(Proyecto),
    ds.getRepository(ModeloCasa), ds.getRepository(Usuario), ds);
  solicitudes = new SolicitudService(ds.getRepository(Solicitud), modelos,
    new ConfigService({ SOLICITUD_RETENCION_DIAS: '365' }), auditoria, ds.getRepository(Reserva),
    ds.getRepository(NotaSolicitud), ds.getRepository(Cotizacion), new CorreoService(new ConfigService({})), ds.getRepository(Local));
}, 120_000);

afterAll(async () => { await ds?.destroy(); });

describe('RF-11 Reservas (PostgreSQL real)', () => {
  it('10 reservas simultáneas de solicitudes distintas sobre la ÚLTIMA unidad: solo 1 tiene éxito', async () => {
    const modelo = await crearModelo(1);
    const sols = await Promise.all(Array.from({ length: 10 }, () => crearSolicitud(modelo)));
    const resultados = await Promise.allSettled(sols.map((s) => reservas.crear({ id_solicitud: s.id, rut: '12345678-5' })));

    const ok = resultados.filter((r) => r.status === 'fulfilled');
    const rechazos = resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(rechazos).toHaveLength(9);
    rechazos.forEach((r) => expect(r.reason).toBeInstanceOf(ConflictException));
    const m = await recargar(modelo.id);
    expect(m.unidadesReservadas).toBe(1);
    expect(m.estado).toBe('RESERVADO');
    expect(await ds.getRepository(Reserva).count({ where: { solicitud: { modeloCasa: { id: modelo.id } } } })).toBe(1);
  });

  it('5 reservas simultáneas de la MISMA solicitud: solo 1 activa (409 al resto)', async () => {
    const modelo = await crearModelo(5);
    const s = await crearSolicitud(modelo);
    const resultados = await Promise.allSettled(Array.from({ length: 5 }, () => reservas.crear({ id_solicitud: s.id, rut: '12345678-5' })));
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await recargar(modelo.id)).unidadesReservadas).toBe(1);
  });

  it('VENDIDA y ANULADA son estados finales; cambios simultáneos aplican solo uno', async () => {
    const modelo = await crearModelo(2);
    const r1 = await reservas.crear({ id_solicitud: (await crearSolicitud(modelo)).id, rut: '12345678-5' });
    const r2 = await reservas.crear({ id_solicitud: (await crearSolicitud(modelo)).id, rut: '12345678-5' });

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
    expect(m.unidadesReservadas + m.unidadesVendidas).toBeLessThanOrEqual(1);
  });

  it('anular libera la unidad y la misma solicitud puede volver a reservar', async () => {
    const modelo = await crearModelo(1);
    const s = await crearSolicitud(modelo);
    const r = await reservas.crear({ id_solicitud: s.id, rut: '12345678-5' });
    await reservas.cambiarEstado(r.id, EstadoReserva.ANULADA);
    expect((await recargar(modelo.id)).estado).toBe('DISPONIBLE');
    await expect(reservas.crear({ id_solicitud: s.id, rut: '12345678-5' })).resolves.toBeDefined();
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
    const r = await reservas.crear({ id_solicitud: conReserva.id, rut: '12345678-5' });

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
    await reservas.crear({ id_solicitud: viejaReservada.id, rut: '12345678-5' });
    const rv = await reservas.crear({ id_solicitud: viejaVendida.id, rut: '12345678-5' });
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
    const r = await reservas.crear({ id_solicitud: s.id, rut: '12345678-5' });
    await reservas.cambiarEstado(r.id, EstadoReserva.ANULADA);

    await solicitudes.eliminarSolicitud(s.id);
    expect(await ds.getRepository(Reserva).count({ where: { id: r.id } })).toBe(0);
  });

  it('la BD rechaza borrar una solicitud con reserva activa aunque alguien se salte el servicio', async () => {
    const modelo = await crearModelo(2);
    const s = await crearSolicitud(modelo);
    await reservas.crear({ id_solicitud: s.id, rut: '12345678-5' });

    await expect(ds.query('DELETE FROM solicitud WHERE id = $1', [s.id])).rejects.toMatchObject({ constraint: 'FK_reserva_solicitud' });
    await expect(solicitudes.eliminarSolicitud(s.id)).rejects.toBeInstanceOf(ConflictException);
    expect(await contarReservas(modelo)).toBe(1);
  });

  it('borrar y reservar la misma solicitud al mismo tiempo: gana uno solo y el contador de unidades nunca se descuadra', async () => {
    for (let i = 0; i < 20; i++) {
      const modelo = await crearModelo(3);
      const s = await crearSolicitud(modelo);
      const [borrado, reserva] = await Promise.allSettled([
        solicitudes.eliminarSolicitud(s.id),
        reservas.crear({ id_solicitud: s.id, rut: '12345678-5' }),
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
    const [libre, conDos, conUna] = await Promise.all(['A', 'B', 'C'].map((letra) => modelos.save(modelos.create({
      nombreModelo: `Borrar ${letra}`, tipoOperacion: 'VENTA', dormitorios: 2, banos: 1, superficieConstruida: 60,
      superficieTerreno: 100, precio: 2000, moneda: 'UF', imgPrincipal: 'https://ejemplo/img.png', unidades: 1, proyecto: otro,
    }))));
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

    await ds.query(`DELETE FROM solicitud WHERE id_modelo_casa IN ($1, $2)`, [conDos.id, conUna.id]);
    await expect(servicio.eliminarProyecto(otro.id)).resolves.toEqual({ nombre: 'Proyecto a borrar' });
    expect(await modelos.countBy({ proyecto: { id: otro.id } })).toBe(0);
    expect(await proyectos.existsBy({ id: otro.id })).toBe(false);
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
