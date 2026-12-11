import { calcularEstado } from './modelo-casa.enum';

describe('calcularEstado', () => {
  it.each([
    [5, 2, 1, 'DISPONIBLE'],
    [3, 1, 2, 'RESERVADO'],
    [3, 0, 3, 'VENDIDO'],
    [10, 0, 0, 'DISPONIBLE'],
  ])('calcularEstado(%i, %i, %i) = %s', (u, r, v, esperado) => {
    expect(calcularEstado(u, r, v)).toBe(esperado);
  });

  it.each([
    // Una casa en arriendo no cuenta como libre para la venta, salvo que esté disponible para arrendar.
    [10, 0, 9, 1, 1, 'DISPONIBLE'],
    [10, 0, 9, 1, 0, 'VENDIDO'],
    [10, 1, 8, 1, 0, 'RESERVADO'],
    [10, 0, 5, 1, 0, 'DISPONIBLE'],
  ])('calcularEstado(%i, %i, %i, enArriendo %i, arriendoDisponibles %i) = %s', (u, r, v, enArriendo, arriendoDisponibles, esperado) => {
    expect(calcularEstado(u, r, v, enArriendo, arriendoDisponibles)).toBe(esperado);
  });
});
