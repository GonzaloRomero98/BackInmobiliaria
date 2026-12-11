import { BadRequestException } from '@nestjs/common';
import { aPedido } from './agregarUnidades.dto';

describe('aPedido', () => {
  const mensaje = new BadRequestException('Indica una cantidad o un rango de pisos con terminación');

  it('una cantidad sola es de casas', () => {
    expect(aPedido({ cantidad: 5 })).toEqual({ cantidad: 5 });
  });

  it('piso desde, piso hasta y terminación son de departamentos', () => {
    expect(aPedido({ pisoDesde: 1, pisoHasta: 3, terminacion: '01' })).toEqual({ pisoDesde: 1, pisoHasta: 3, terminacion: '01' });
  });

  it('mezclar, dejar el rango incompleto o no mandar nada -> 400', () => {
    expect(() => aPedido({ cantidad: 5, terminacion: '01' })).toThrow(mensaje);
    expect(() => aPedido({ pisoDesde: 1, terminacion: '01' })).toThrow(mensaje);
    expect(() => aPedido({})).toThrow(mensaje);
  });

  it('piso desde mayor que piso hasta -> 400', () => {
    expect(() => aPedido({ pisoDesde: 4, pisoHasta: 2, terminacion: '01' })).toThrow(BadRequestException);
  });

  // El JSON puede traer null: cuenta como campo ausente, no como un valor.
  it('un null en cualquier campo cuenta como ausente -> 400', () => {
    const nulo = null as unknown as number;
    expect(() => aPedido({ pisoDesde: nulo, pisoHasta: 3, terminacion: '01' })).toThrow(mensaje);
    expect(() => aPedido({ pisoDesde: 1, pisoHasta: 2, terminacion: null as unknown as string })).toThrow(mensaje);
    expect(() => aPedido({ cantidad: nulo })).toThrow(mensaje);
  });

  it('un null en los campos del otro tipo no estorba', () => {
    const nulo = null as unknown as number;
    expect(aPedido({ cantidad: 5, pisoDesde: nulo, pisoHasta: nulo, terminacion: null as unknown as string })).toEqual({ cantidad: 5 });
  });
});
