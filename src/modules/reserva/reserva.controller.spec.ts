import { ReservaController } from "./reserva.controller";
import { ReservaService } from "./reserva.service";
import { ROL_KEY } from "../auth/decorator/rol.decorator";
import { RolUsuario } from "../rol/rol.enum";

const SOLICITUD = '11111111-1111-4111-8111-111111111111';
const NUEVA = '22222222-2222-4222-8222-222222222222';
const dto = { id_solicitud: SOLICITUD, rut: '12.345.678-5', id_unidad: SOLICITUD };

describe('ReservaController: detalle de la auditoría', () => {
  const servicio = { crear: jest.fn(), devolver: jest.fn() };
  const controlador = new ReservaController(servicio as unknown as ReservaService);
  const req = { user: { id: 'u1', correo: 'a@b.cl', rol: 'SECRETARIO' } };

  it('deja el número del lote y el modelo', async () => {
    servicio.crear.mockResolvedValue({ reserva: { lote: '7' }, idSolicitud: SOLICITUD, nombreModelo: 'Roble' });
    const res = { locals: {} as Record<string, unknown> };
    await controlador.crear({ ...dto, otroModelo: true }, req as never, res as never);
    expect(res.locals.auditoriaDetalle).toEqual({ numero: '7', modelo: 'Roble', otroModelo: false });
  });

  it('con otro modelo la reserva queda en una solicitud nueva', async () => {
    servicio.crear.mockResolvedValue({ reserva: { lote: '12' }, idSolicitud: NUEVA, nombreModelo: 'Lingue' });
    const res = { locals: {} as Record<string, unknown> };
    await controlador.crear({ ...dto, otroModelo: true }, req as never, res as never);
    expect(res.locals.auditoriaDetalle).toEqual({ numero: '12', modelo: 'Lingue', otroModelo: true });
  });

  it('al devolver una venta deja el número de la casa y el modelo', async () => {
    const reserva = { lote: '9', solicitud: { modeloCasa: { nombreModelo: 'Roble' } } };
    servicio.devolver.mockResolvedValue(reserva);
    const res = { locals: {} as Record<string, unknown> };
    expect(await controlador.devolver(SOLICITUD, req as never, res as never)).toBe(reserva);
    expect(servicio.devolver).toHaveBeenCalledWith(SOLICITUD, 'u1');
    expect(res.locals.auditoriaDetalle).toEqual({ numero: '9', modelo: 'Roble' });
  });

  it('la ruta de devolver es solo de ADMIN', () => {
    const roles = Reflect.getMetadata(ROL_KEY, ReservaController.prototype.devolver);
    expect(roles).toEqual([RolUsuario.ADMIN]);
  });
});
