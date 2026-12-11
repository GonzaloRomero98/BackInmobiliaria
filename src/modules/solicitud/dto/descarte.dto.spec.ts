import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DescartarSolicitudDto } from './descartarSolicitud.dto';
import { ProximoContactoDto } from './proximoContacto.dto';

const errores = async <T extends object>(clase: new () => T, datos: object) =>
  (await validate(plainToInstance(clase, datos))).map((e) => e.property);

describe('DescartarSolicitudDto', () => {
  it('acepta un motivo de la lista sin detalle y "Otro" con detalle (sin espacios al borde)', async () => {
    expect(await errores(DescartarSolicitudDto, { motivo: 'PRECIO' })).toEqual([]);
    const dto = plainToInstance(DescartarSolicitudDto, { motivo: 'OTRO', detalle: '  Se cambió de ciudad ' });
    expect(await validate(dto)).toEqual([]);
    expect(dto.detalle).toBe('Se cambió de ciudad');
  });

  it.each([
    ['motivo inválido', { motivo: 'CARO' }, ['motivo']],
    // Ese motivo solo lo pone la devolución por no pago.
    ['el motivo DEVUELTA', { motivo: 'DEVUELTA' }, ['motivo']],
    ['sin motivo', {}, ['motivo']],
    ['OTRO sin detalle', { motivo: 'OTRO' }, ['detalle']],
    ['OTRO con solo espacios', { motivo: 'OTRO', detalle: '   ' }, ['detalle']],
    ['detalle de más de 200', { motivo: 'OTRO', detalle: 'x'.repeat(201) }, ['detalle']],
  ])('rechaza %s', async (_caso, datos, campos) => {
    expect(await errores(DescartarSolicitudDto, datos)).toEqual(campos);
  });
});

describe('ProximoContactoDto', () => {
  it.each([['2026-12-03'], [null]])('acepta %j', async (fecha) => {
    expect(await errores(ProximoContactoDto, { fecha })).toEqual([]);
  });

  it.each([['2026-02-30'], ['03-12-2026'], ['2026-12-03T10:00:00Z'], [undefined], [12]])('rechaza %j', async (fecha) => {
    expect(await errores(ProximoContactoDto, { fecha })).toEqual(['fecha']);
  });
});
