import { UnidadController } from "./unidad.controller";
import { UnidadService } from "./unidad.service";

const ID = '11111111-1111-4111-8111-111111111111';
const modelo = { id: ID, nombreModelo: 'Roble', tipoVivienda: 'CASA', activo: true };
const unidad = (numero:string) => ({ id: ID, numero, piso: null, estado: 'LIBRE', modelo });

describe('UnidadController: detalle de la auditoría', () => {
  const servicio = { agregar: jest.fn() };
  const controlador = new UnidadController(servicio as unknown as UnidadService);
  const respuesta = () => ({ locals: {} as Record<string, unknown> });

  it('agregar deja la cantidad y el nombre del modelo', async () => {
    servicio.agregar.mockResolvedValue([unidad('1'), unidad('2'), unidad('3')]);
    const res = respuesta();
    await controlador.agregar(ID, { cantidad: 3 }, res as never);
    expect(res.locals.auditoriaDetalle).toEqual({ cantidad: 3, modelo: 'Roble' });
  });

  it('agregar departamentos cuenta un departamento por piso', async () => {
    servicio.agregar.mockResolvedValue([unidad('101')]);
    const res = respuesta();
    await controlador.agregar(ID, { pisoDesde: 2, pisoHasta: 6, terminacion: '01' }, res as never);
    expect(res.locals.auditoriaDetalle).toEqual({ cantidad: 5, modelo: 'Roble' });
  });

  describe('arriendo', () => {
    const servicioArriendo = { fijarArriendo: jest.fn(), sacarDelArriendo: jest.fn(), cambiarEstadoArriendo: jest.fn() };
    const controladorArriendo = new UnidadController(servicioArriendo as unknown as UnidadService);
    const casa = { ...unidad('9'), estado: 'EN_ARRIENDO', renta: 450000 };

    it('fijar deja el número y si solo cambió la renta, y no devuelve ese indicador al cliente', async () => {
      const res = respuesta();
      servicioArriendo.fijarArriendo.mockResolvedValue({ ...casa, cambioRenta: false });
      await expect(controladorArriendo.fijarArriendo(ID, { renta: 450000 }, res as never)).resolves.toEqual(casa);
      expect(servicioArriendo.fijarArriendo).toHaveBeenCalledWith(ID, 450000);
      expect(res.locals.auditoriaDetalle).toEqual({ numero: '9', cambioRenta: false });
      servicioArriendo.fijarArriendo.mockResolvedValue({ ...casa, cambioRenta: true });
      const otra = respuesta();
      await controladorArriendo.fijarArriendo(ID, { renta: 500000 }, otra as never);
      expect(otra.locals.auditoriaDetalle).toEqual({ numero: '9', cambioRenta: true });
    });

    it('sacar deja el número', async () => {
      servicioArriendo.sacarDelArriendo.mockResolvedValue({ ...casa, estado: 'LIBRE', renta: null });
      const res = respuesta();
      await controladorArriendo.sacarDelArriendo(ID, res as never);
      expect(servicioArriendo.sacarDelArriendo).toHaveBeenCalledWith(ID);
      expect(res.locals.auditoriaDetalle).toEqual({ numero: '9' });
    });

    it('cambiar el estado deja el número y el estado nuevo', async () => {
      servicioArriendo.cambiarEstadoArriendo.mockResolvedValue({ ...casa, estado: 'ARRENDADA' });
      const res = respuesta();
      await controladorArriendo.cambiarEstadoArriendo(ID, { estado: 'ARRENDADA' }, res as never);
      expect(servicioArriendo.cambiarEstadoArriendo).toHaveBeenCalledWith(ID, 'ARRENDADA');
      expect(res.locals.auditoriaDetalle).toEqual({ numero: '9', estado: 'ARRENDADA' });
    });
  });
});
