import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CrearSolicitudDto } from './crearSolicitud.dto';

const MODELO = '11111111-1111-4111-8111-111111111111';
const UNIDAD = '22222222-2222-4222-8222-222222222222';
const base = { nombre: 'Juan', apellido: 'Pérez', correo: 'j@p.cl', celular: '+56911111111', aceptaPrivacidad: true };
const errores = async (datos: object) => (await validate(plainToInstance(CrearSolicitudDto, { ...base, ...datos }))).map((e) => e.property);

describe('CrearSolicitudDto: id_unidad', () => {
  it('se acepta junto con el modelo, y es opcional', async () => {
    expect(await errores({ id_modelo_casa: MODELO, id_unidad: UNIDAD })).toEqual([]);
    expect(await errores({ id_modelo_casa: MODELO })).toEqual([]);
  });

  it('sin modelo se rechaza (con un local tampoco)', async () => {
    expect(await errores({ id_unidad: UNIDAD })).toEqual(['id_unidad']);
    expect(await errores({ id_local: MODELO, id_unidad: UNIDAD })).toEqual(['id_unidad']);
  });

  it('debe ser un uuid', async () => {
    expect(await errores({ id_modelo_casa: MODELO, id_unidad: '9' })).toEqual(['id_unidad']);
  });
});
