import { analizarRuta, describirAccion } from './auditoria.descripcion';

const ID = '11111111-1111-4111-8111-111111111111';
const FOTO = '22222222-2222-4222-8222-222222222222';
const registro = (metodo: string | null, ruta: string | null, extra: Partial<{ estado: number; exito: boolean; accion: string; detalle: Record<string, unknown> }> = {}) => ({
  accion: extra.accion ?? `${metodo} ${ruta}`, metodo, ruta, estado: extra.estado ?? 200, exito: extra.exito ?? true, detalle: extra.detalle ?? null,
});
const nombres = new Map([[ID, 'Los Robles']]);

describe('analizarRuta', () => {
  it('reemplaza los UUID por :id y separa recurso e id', () => {
    expect(analizarRuta(`/api/modeloCasa/${ID}/fotos/${FOTO}`)).toEqual({ recurso: 'modeloCasa', id: ID, patron: 'modeloCasa/:id/fotos/:id' });
    expect(analizarRuta('/api/usuarios/me/contrasena')).toEqual({ recurso: 'usuarios', id: null, patron: 'usuarios/me/contrasena' });
  });

  it('null si no es una ruta de la API', () => {
    expect(analizarRuta(null)).toBeNull();
    expect(analizarRuta('/otra')).toBeNull();
    expect(analizarRuta('/api/')).toBeNull();
  });
});

describe('describirAccion', () => {
  it.each([
    ['PATCH', `/api/proyectos/${ID}/publicar`, 'Volvió a publicar el proyecto «Los Robles»'],
    ['DELETE', `/api/proyectos/${ID}`, 'Despublicó el proyecto «Los Robles»'],
    ['DELETE', `/api/modeloCasa/${ID}/fotos/${FOTO}`, 'Eliminó una foto del modelo «Los Robles»'],
    ['POST', `/api/modeloCasa/${ID}/fotos`, 'Agregó una foto al modelo «Los Robles»'],
    ['PATCH', '/api/usuarios/me/contrasena', 'Cambió su contraseña'],
    ['DELETE', '/api/solicitudes', 'Eliminó las solicitudes de un titular (derecho de supresión)'],
    ['GET', `/api/solicitudes/${ID}`, 'Consultó el detalle de una solicitud'],
    ['GET', '/api/usuarios', 'Consultó la lista de usuarios'],
    ['POST', '/api/auth/registro', 'Pidió crear una cuenta de propietario'],
    ['POST', '/api/auth/confirmar', 'Confirmó el correo de su cuenta'],
    ['PATCH', `/api/solicitudes/${ID}/descarte`, 'Descartó una solicitud'],
    ['DELETE', `/api/solicitudes/${ID}/descarte`, 'Reactivó una solicitud'],
    ['PATCH', `/api/solicitudes/${ID}/proximo-contacto`, 'Agendó el próximo contacto de una solicitud'],
    ['POST', `/api/proyectos/${ID}/locales`, 'Agregó un local al proyecto «Los Robles»'],
    ['POST', `/api/proyectos/${FOTO}/locales`, 'Agregó un local a un proyecto'],
    ['PATCH', `/api/locales/${FOTO}`, 'Editó un local'],
    ['DELETE', `/api/locales/${FOTO}`, 'Eliminó un local'],
  ])('%s %s', (metodo, ruta, esperado) => {
    expect(describirAccion(registro(metodo, ruta), nombres)).toBe(esperado);
  });

  it('el descarte dice el motivo que dejó el controlador (sin el texto libre)', () => {
    expect(describirAccion(registro('PATCH', `/api/solicitudes/${ID}/descarte`, { detalle: { motivo: 'OTRA_OPCION' } }), nombres))
      .toBe('Descartó una solicitud (Compró o arrendó en otro lado)');
  });

  it('el cambio de estado de un local nombra el local y su strip center que dejó el controlador', () => {
    const estado = (detalle: Record<string, unknown> | undefined) => describirAccion(registro('PATCH', `/api/locales/${FOTO}/estado`, { detalle }), nombres);
    expect(estado({ nombre: '3 · Strip Norte', estado: 'ARRENDADO' })).toBe('Marcó el local «3 · Strip Norte» como arrendado');
    expect(estado({ nombre: '3 · Strip Norte', estado: 'DISPONIBLE' })).toBe('Marcó el local «3 · Strip Norte» como disponible');
    // Si falló (409, 404), el controlador no dejó detalle.
    expect(estado(undefined)).toBe('Cambió el estado de un local');
  });

  it('devolver una venta dice la casa y el modelo que dejó el controlador', () => {
    const devolver = (detalle?: Record<string, unknown>) => describirAccion(registro('PATCH', `/api/reservas/${ID}/devolver`, { detalle }), nombres);
    expect(devolver({ numero: '9', modelo: 'Roble' })).toBe('Marcó devuelta la venta de la casa 9 del modelo «Roble»');
    // Si falló (409, 404) o la reserva no tenía unidad, no hay número.
    expect(devolver(undefined)).toBe('Marcó devuelta una venta');
    expect(devolver({ numero: null, modelo: 'Roble' })).toBe('Marcó devuelta una venta');
  });

  it('las unidades del plano: agregar, renombrar y borrar', () => {
    const agregar = (detalle?: Record<string, unknown>) => describirAccion(registro('POST', `/api/modeloCasa/admin/${FOTO}/unidades`, { detalle }), nombres);
    expect(agregar({ cantidad: 10, modelo: 'Roble' })).toBe('Agregó 10 unidades al modelo «Roble»');
    expect(agregar({ cantidad: 1, modelo: 'Roble' })).toBe('Agregó 1 unidad al modelo «Roble»');
    // Si falló (400, 409), el controlador no dejó detalle.
    expect(agregar(undefined)).toBe('Agregó unidades a un modelo');
    expect(describirAccion(registro('PATCH', `/api/unidades/${FOTO}`), nombres)).toBe('Renombró una unidad');
    expect(describirAccion(registro('DELETE', `/api/unidades/${FOTO}`), nombres)).toBe('Borró una unidad');
  });

  it('el arriendo de una casa dice el número que dejó el controlador', () => {
    const accion = (metodo: string, ruta: string, detalle?: Record<string, unknown>) => describirAccion(registro(metodo, `/api/unidades/${FOTO}${ruta}`, { detalle }), nombres);
    expect(accion('PATCH', '/arriendo', { numero: '9', cambioRenta: false })).toBe('Puso en arriendo la casa 9');
    expect(accion('PATCH', '/arriendo', { numero: '9', cambioRenta: true })).toBe('Cambió la renta de la casa 9');
    expect(accion('DELETE', '/arriendo', { numero: '9' })).toBe('Sacó del arriendo la casa 9');
    expect(accion('PATCH', '/arriendo/estado', { numero: '9', estado: 'ARRENDADA' })).toBe('Marcó arrendada la casa 9');
    expect(accion('PATCH', '/arriendo/estado', { numero: '9', estado: 'DISPONIBLE' })).toBe('Volvió a disponible la casa 9');
    // Si falló (400, 409, 404), el controlador no dejó detalle.
    expect(accion('PATCH', '/arriendo')).toBe('Puso en arriendo una casa');
    expect(accion('DELETE', '/arriendo')).toBe('Sacó una casa del arriendo');
    expect(accion('PATCH', '/arriendo/estado')).toBe('Cambió el estado de arriendo de una casa');
  });

  it('una reserva dice el lote y, con otro modelo, que se creó una solicitud nueva', () => {
    const reservar = (detalle?: Record<string, unknown>) => describirAccion(registro('POST', '/api/reservas', { detalle }), nombres);
    expect(reservar({ numero: '7', modelo: 'Roble', otroModelo: false })).toBe('Reservó la unidad 7');
    expect(reservar({ numero: '12', modelo: 'Lingue', otroModelo: true })).toBe('Reservó la unidad 12 del modelo «Lingue» creando una solicitud nueva');
    expect(reservar(undefined)).toBe('Registró una reserva');
  });

  it('un recurso eliminado se nombra con el nombre guardado en el detalle', () => {
    expect(describirAccion(registro('DELETE', `/api/proyectos/${FOTO}/definitivo`, { detalle: { nombre: 'Las Lomas' } }), nombres)).toBe('Eliminó definitivamente el proyecto «Las Lomas»');
    expect(describirAccion(registro('DELETE', `/api/modeloCasa/${FOTO}/definitivo`), nombres)).toBe('Eliminó definitivamente un modelo');
  });

  it('un guardado que excedió la normativa lo dice con los m²', () => {
    const detalle = { excesoNormativa: { exceso: 12.5, maximoConstruido: 150 } };
    expect(describirAccion(registro('PATCH', `/api/modeloCasa/${FOTO}`, { detalle }), nombres))
      .toBe('Editó un modelo: se guardó excediendo la normativa en 12,5 m² (máx. 150 m²)');
  });

  it('si el recurso ya no se encuentra, usa un artículo indefinido', () => {
    expect(describirAccion(registro('PATCH', `/api/proyectos/${FOTO}`), nombres)).toBe('Editó un proyecto');
    expect(describirAccion(registro('PUT', `/api/proyectos/${FOTO}/normativa`), nombres)).toBe('Guardó la normativa de un proyecto');
    expect(describirAccion(registro('POST', `/api/modeloCasa/${FOTO}/fotos`), nombres)).toBe('Agregó una foto a un modelo');
  });

  it.each([
    [200, true, 'Inició sesión'],
    [401, false, 'Inicio de sesión fallido'],
    [429, false, 'Inicio de sesión bloqueado por demasiados intentos'],
    [400, false, 'Intento de inicio de sesión con datos inválidos'],
  ])('login con estado %i', (estado, exito, esperado) => {
    expect(describirAccion(registro('POST', '/api/auth/login', { estado, exito }), nombres)).toBe(esperado);
  });

  it('acciones internas usan su detalle', () => {
    expect(describirAccion(registro(null, null, { accion: 'EXPORTAR_SOLICITUDES', detalle: { cantidad: 12 } }), nombres))
      .toBe('Exportó las solicitudes a Excel (12)');
    expect(describirAccion(registro(null, null, { accion: 'RETENCION_SOLICITUDES', detalle: { dias: 365, eliminadas: 3 } }), nombres))
      .toBe('Borrado automático por retención: 3 solicitudes con más de 365 días');
    expect(describirAccion(registro(null, null, { accion: 'RETENCION_AUDITORIA', detalle: { eliminados: 40 } }), nombres))
      .toBe('Borrado automático por retención: 40 registros de auditoría con más de 2 años');
  });

  it('null para acciones que no están en la tabla (la vista muestra la técnica)', () => {
    expect(describirAccion(registro('GET', '/api/proyectos/admin', { estado: 403, exito: false }), nombres)).toBeNull();
  });
});
