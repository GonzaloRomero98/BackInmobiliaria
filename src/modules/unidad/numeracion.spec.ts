import { numerosDepto, ordenNatural, siguientesNumeros } from './numeracion';

describe('numeracion', () => {
  describe('siguientesNumeros', () => {
    it('sigue desde el mayor número que es solo dígitos e ignora los renombrados', () => {
      expect(siguientesNumeros(['1', '2', 'A-12', '10'], 2)).toEqual(['11', '12']);
    });

    it('sin unidades previas empieza en 1', () => {
      expect(siguientesNumeros([], 3)).toEqual(['1', '2', '3']);
    });
  });

  describe('numerosDepto', () => {
    it('une cada piso con la terminación', () => {
      expect(numerosDepto(1, 3, '01')).toEqual([
        { numero: '101', piso: 1 },
        { numero: '201', piso: 2 },
        { numero: '301', piso: 3 },
      ]);
    });
  });

  describe('ordenNatural', () => {
    it('deja "2" antes de "10" y "2A" después de "2"', () => {
      expect(['10', '2A', '2', '1'].sort(ordenNatural)).toEqual(['1', '2', '2A', '10']);
    });
  });
});
