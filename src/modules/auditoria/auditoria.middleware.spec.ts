import { EventEmitter } from 'events';
import { Request, Response } from 'express';
import { AuditoriaMiddleware } from './auditoria.middleware';
import { AuditoriaService } from './auditoria.service';

describe('AuditoriaMiddleware', () => {
  const auditoria = { registrar: jest.fn() };
  const middleware = new AuditoriaMiddleware(auditoria as unknown as AuditoriaService);

  function ejecutar(req: Partial<Request>, estado: number, locals: Record<string, unknown> = {}) {
    const res = Object.assign(new EventEmitter(), { statusCode: estado, locals });
    const next = jest.fn();
    middleware.use({ ip: '1.2.3.4', ...req } as Request, res as unknown as Response, next);
    expect(next).toHaveBeenCalled();
    res.emit('finish');
  }

  beforeEach(() => auditoria.registrar.mockReset());

  it('registra operaciones que modifican datos con el usuario autenticado', () => {
    ejecutar({
      method: 'PATCH', originalUrl: '/api/solicitudes/abc/contactado?x=1',
      user: { id: 'u1', correo: 'a@x.cl', rol: 'SECRETARIO' },
    } as Partial<Request>, 200);

    expect(auditoria.registrar).toHaveBeenCalledWith({
      accion: 'PATCH /api/solicitudes/abc/contactado', metodo: 'PATCH', ruta: '/api/solicitudes/abc/contactado',
      estado: 200, exito: true, idUsuario: 'u1', correo: 'a@x.cl', rol: 'SECRETARIO', ip: '1.2.3.4', detalle: null,
    });
  });

  it('guarda el detalle que deja el controlador (el nombre de lo que se eliminó)', () => {
    ejecutar({ method: 'DELETE', originalUrl: '/api/proyectos/abc/definitivo' }, 200, { auditoriaDetalle: { nombre: 'Los Robles' } });
    expect(auditoria.registrar.mock.calls[0][0]).toMatchObject({ ruta: '/api/proyectos/abc/definitivo', detalle: { nombre: 'Los Robles' } });
  });

  it('en login guarda el correo intentado pero nunca la contraseña', () => {
    ejecutar({ method: 'POST', originalUrl: '/api/auth/login', body: { correo: 'x@x.cl', contrasena: 'secreta' } }, 401);

    const registro = auditoria.registrar.mock.calls[0][0];
    expect(registro).toMatchObject({ correo: 'x@x.cl', exito: false, estado: 401 });
    expect(JSON.stringify(registro)).not.toContain('secreta');
  });

  it('registra GET rechazados por autorización', () => {
    ejecutar({ method: 'GET', originalUrl: '/api/solicitudes' }, 403);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ estado: 403, exito: false }));
  });

  it('no registra lecturas normales', () => {
    ejecutar({ method: 'GET', originalUrl: '/api/proyectos' }, 200);
    // El panel pide el perfil propio en cada página: no es una lectura de datos de terceros.
    ejecutar({ method: 'GET', originalUrl: '/api/usuarios/me' }, 200);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it.each(['/api/solicitudes', '/api/solicitudes?pagina=2', '/api/solicitudes/0f8fad5b-d9cb-469f-a165-70867728950e', '/api/metricas', '/api/metricas/seguimiento', '/api/usuarios'])(
    'registra quién leyó datos personales: GET %s', (url) => {
      ejecutar({ method: 'GET', originalUrl: url, user: { id: 'u1', correo: 'a@x.cl', rol: 'SECRETARIO' } } as Partial<Request>, 200);
      expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ metodo: 'GET', exito: true, idUsuario: 'u1' }));
    });

  it('la métrica pública de uso 3D/RA no llena la auditoría, pero sus rechazos sí se registran', () => {
    ejecutar({ method: 'POST', originalUrl: '/api/metricas/eventos' }, 204);
    expect(auditoria.registrar).not.toHaveBeenCalled();
    ejecutar({ method: 'POST', originalUrl: '/api/metricas/eventos' }, 429);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ estado: 429, exito: false }));
  });

  it('la exportación no se duplica: la registra el servicio con la cantidad exportada', () => {
    ejecutar({ method: 'GET', originalUrl: '/api/solicitudes/exportar' }, 200);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('el resumen (solo el número de pendientes, consultado en cada navegación) no se registra', () => {
    ejecutar({ method: 'GET', originalUrl: '/api/solicitudes/resumen' }, 200);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });
});
