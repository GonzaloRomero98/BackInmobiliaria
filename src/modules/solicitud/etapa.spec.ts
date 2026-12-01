import { calcularEtapa } from './etapa';

describe('calcularEtapa', () => {
  const base = { descartadoEn: null, reservas: [], visitaEstado: null, contactado: false } as Parameters<typeof calcularEtapa>[0];
  const reservada = [{ estado: 'RESERVADA' }] as typeof base.reservas;

  it.each([
    ['NUEVO', {}, false],
    ['CONTACTADO', { contactado: true }, false],
    ['VISITO', { contactado: true, visitaEstado: 'ASISTIO' }, false],
    ['COTIZADO', { contactado: true }, true],
    ['RESERVO', { reservas: [{ estado: 'VENDIDA' }] }, false],
    ['DESCARTADO', { descartadoEn: new Date() }, false],
  ])('%s', (etapa, cambios, cotizada) => {
    expect(calcularEtapa({ ...base, ...cambios } as typeof base, cotizada)).toBe(etapa);
  });

  it('gana la primera que se cumple: descartada con cotización y reservada con visita', () => {
    expect(calcularEtapa({ ...base, descartadoEn: new Date(), contactado: true }, true)).toBe('DESCARTADO');
    expect(calcularEtapa({ ...base, reservas: reservada, visitaEstado: 'ASISTIO' as never, contactado: true }, true)).toBe('RESERVO');
  });

  it('una reserva anulada no cuenta, y una visita sin asistencia tampoco', () => {
    expect(calcularEtapa({ ...base, reservas: [{ estado: 'ANULADA' }] as typeof base.reservas, contactado: true, visitaEstado: 'NO_ASISTIO' as never }, false)).toBe('CONTACTADO');
    expect(calcularEtapa({ ...base, reservas: undefined as never }, false)).toBe('NUEVO');
  });
});
