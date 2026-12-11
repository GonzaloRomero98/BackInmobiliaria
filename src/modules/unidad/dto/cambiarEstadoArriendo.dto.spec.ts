import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CambiarEstadoArriendoDto } from './cambiarEstadoArriendo.dto';

describe('CambiarEstadoArriendoDto', () => {
  const errores = async (cuerpo: object) => validate(plainToInstance(CambiarEstadoArriendoDto, cuerpo));

  it.each(['DISPONIBLE', 'ARRENDADA'])('estado %s es válido', async (estado) => {
    expect(await errores({ estado })).toHaveLength(0);
  });

  it.each(['LIBRE', 'EN_ARRIENDO', 'arrendada', '', null, undefined])('estado %s -> error', async (estado) => {
    expect(await errores({ estado })).toHaveLength(1);
  });
});
