import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConfirmarCorreoDto, RegistroDto } from './registro.dto';

const BASE = {
  nombre: '  Ana Pérez ', correo: '  Ana@Correo.CL ', contrasena: 'Inmocap2026',
  rut: '11.111.111-1', celular: '9 1234 5678', aceptaPrivacidad: true,
};

async function revisar(datos: Record<string, unknown>) {
  const dto = plainToInstance(RegistroDto, datos);
  return { dto, errores: (await validate(dto)).map((e) => e.property) };
}

describe('RegistroDto', () => {
  it('normaliza correo (sin espacios y en minúsculas), nombre, RUT y celular', async () => {
    const { dto, errores } = await revisar(BASE);
    expect(errores).toEqual([]);
    expect(dto).toMatchObject({ nombre: 'Ana Pérez', correo: 'ana@correo.cl', rut: '11111111-1', celular: '+56912345678' });
  });

  it.each([
    ['rut', { rut: '11.111.111-2' }],
    ['celular', { celular: '22 123 4567' }],
    ['contrasena', { contrasena: 'corta' }],
    ['correo', { correo: 'no-es-correo' }],
    ['nombre', { nombre: '   ' }],
    ['nombre', { nombre: 'x'.repeat(101) }],
    ['aceptaPrivacidad', { aceptaPrivacidad: false }],
  ])('rechaza %s inválido', async (campo, cambio) => {
    expect((await revisar({ ...BASE, ...cambio })).errores).toEqual([campo]);
  });
});

describe('ConfirmarCorreoDto', () => {
  it.each([['a'.repeat(64), 0], ['A'.repeat(64), 1], ['a'.repeat(63), 1], ['x'.repeat(64), 1]])('token %s -> %i errores', async (token, n) => {
    const errores = await validate(plainToInstance(ConfirmarCorreoDto, { token, contrasena: 'x' }));
    expect(errores).toHaveLength(n);
  });
});
