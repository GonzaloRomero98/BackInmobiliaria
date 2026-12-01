import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CrearUsuarioDto } from './crearUsuario.dto';

async function erroresContrasena(contrasena: string) {
  const dto = plainToInstance(CrearUsuarioDto, { correo: 'a@x.cl', nombre: 'A', rol: 'ADMIN', contrasena });
  return (await validate(dto)).filter((e) => e.property === 'contrasena');
}

describe('CrearUsuarioDto - política de contraseñas', () => {
  it.each(['Corta1A', 'sinmayuscula1', 'SINMINUSCULA1', 'SinNumeroAqui'])('rechaza "%s"', async (c) => {
    expect(await erroresContrasena(c)).toHaveLength(1);
  });

  it('acepta 10+ caracteres con mayúscula, minúscula y número', async () => {
    expect(await erroresContrasena('Inmocap2026')).toHaveLength(0);
  });
});

describe('CrearUsuarioDto - rol', () => {
  const erroresRol = async (rol: string) => {
    const dto = plainToInstance(CrearUsuarioDto, { correo: 'a@x.cl', nombre: 'A', contrasena: 'Inmocap2026', rol });
    return (await validate(dto)).filter((e) => e.property === 'rol');
  };

  it.each(['ADMIN', 'SECRETARIO'])('acepta %s', async (rol) => {
    expect(await erroresRol(rol)).toHaveLength(0);
  });

  // Los propietarios se registran solos; el admin solo crea personal.
  it.each(['PROPIETARIO', 'OTRO'])('rechaza %s', async (rol) => {
    expect(await erroresRol(rol)).toHaveLength(1);
  });
});
