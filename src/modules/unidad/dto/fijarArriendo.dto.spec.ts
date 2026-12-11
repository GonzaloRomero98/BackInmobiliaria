import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FijarArriendoDto } from './fijarArriendo.dto';

describe('FijarArriendoDto', () => {
  const errores = async (cuerpo: object) => validate(plainToInstance(FijarArriendoDto, cuerpo));

  it.each([1, 450000, 100000000])('renta %s es válida', async (renta) => {
    expect(await errores({ renta })).toHaveLength(0);
  });

  it.each([0, -5, 100000001, 450000.5, '450000', null, undefined])('renta %s -> error', async (renta) => {
    expect(await errores({ renta })).toHaveLength(1);
  });
});
