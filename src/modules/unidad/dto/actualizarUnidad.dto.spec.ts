import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ActualizarUnidadDto } from './actualizarUnidad.dto';

describe('ActualizarUnidadDto', () => {
  const errores = async (cuerpo: object) => validate(plainToInstance(ActualizarUnidadDto, cuerpo));

  it('numero null -> error (la columna no admite null)', async () => {
    expect(await errores({ numero: null })).toHaveLength(1);
  });

  it('piso null es válido: deja la unidad sin piso', async () => {
    expect(await errores({ piso: null })).toHaveLength(0);
  });

  it('solo piso, o número con espacios, son válidos', async () => {
    expect(await errores({ piso: 3 })).toHaveLength(0);
    expect(await errores({ numero: ' 7 ' })).toHaveLength(0);
  });
});
