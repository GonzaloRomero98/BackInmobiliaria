import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { AuthService, BLOQUEO_MS, MAX_INTENTOS_FALLIDOS } from './auth.service';
import { UsuarioService } from '../usuario/usuario.service';
import { RolUsuario } from '../rol/rol.enum';
import { QueryFailedError, Repository } from 'typeorm';
import { SesionCerrada } from './entities/sesionCerrada.entity';
import { Usuario } from '../usuario/entities/usuario.entity';
import { RolService } from '../rol/rol.service';
import { CorreoService } from '../correo/correo.service';

const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');
// Deja correr las promesas que el servicio no espera (el envío de correos).
const esperarCorreos = () => new Promise((resolve) => setImmediate(resolve));

describe('AuthService', () => {
  const jwtService = new JwtService({ secret: 'test-secret', signOptions: { expiresIn: '8h' } });
  let usuarioService: { usuarioPorCorreo: jest.Mock };
  let authService: AuthService;
  let sesionesCerradas: { save: jest.Mock; delete: jest.Mock };
  let usuarios: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock; update: jest.Mock; delete: jest.Mock };
  let rolService: { ObtenerRolByNombre: jest.Mock };
  let correo: { enviarDesdeWeb: jest.Mock };

  beforeEach(() => {
    usuarioService = { usuarioPorCorreo: jest.fn() };
    sesionesCerradas = { save: jest.fn(), delete: jest.fn().mockResolvedValue({ affected: 2 }) };
    usuarios = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => ({ id: 'nuevo', ...x })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 3 }),
    };
    rolService = { ObtenerRolByNombre: jest.fn().mockResolvedValue({ id: 3, nombre: RolUsuario.PROPIETARIO }) };
    correo = { enviarDesdeWeb: jest.fn().mockResolvedValue(undefined) };
    authService = new AuthService(
      usuarioService as unknown as UsuarioService,
      jwtService,
      sesionesCerradas as unknown as Repository<SesionCerrada>,
      usuarios as unknown as Repository<Usuario>,
      rolService as unknown as RolService,
      correo as unknown as CorreoService,
      new ConfigService({ URL_SITIO: 'https://inmocap.cl/', CORS_ORIGINS: 'http://otro' }),
    );
  });

  describe('registro de propietarios', () => {
    const dto = {
      nombre: 'Ana Pérez', correo: 'ana@correo.cl', contrasena: 'Inmocap2026x',
      rut: '11111111-1', celular: '+56912345678', aceptaPrivacidad: true,
    };
    const confirmada = { id: 'u1', correo: 'ana@correo.cl', nombre: 'Ana', activo: true, correoConfirmadoEn: new Date(), rol: { nombre: RolUsuario.PROPIETARIO } };
    const pendiente = { ...confirmada, nombre: 'Otro', correoConfirmadoEn: null };
    // El token viaja solo en el enlace del correo; se recupera de ahí.
    const tokenDelCorreo = () => /\/confirmar\?token=([0-9a-f]{64})\b/.exec(correo.enviarDesdeWeb.mock.calls[0][2])![1];

    it('correo nuevo: crea un PROPIETARIO sin confirmar y envía el enlace; solo guarda el SHA-256 del token, que vence en 24 h', async () => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(null);
      await authService.registrarPropietario(dto);
      await esperarCorreos();

      const guardado = usuarios.save.mock.calls[0][0];
      expect(guardado).toMatchObject({
        correo: 'ana@correo.cl', nombre: 'Ana Pérez', rut: '11111111-1', celular: '+56912345678',
        correoConfirmadoEn: null, rol: { nombre: RolUsuario.PROPIETARIO },
      });
      expect(await bcrypt.compare(dto.contrasena, guardado.contrasena)).toBe(true);
      expect(Math.abs(guardado.consentimientoEn.getTime() - Date.now())).toBeLessThan(5_000);
      expect(Math.abs(guardado.tokenConfirmacionVence.getTime() - Date.now() - 24 * 3600_000)).toBeLessThan(5_000);

      expect(correo.enviarDesdeWeb).toHaveBeenCalledTimes(1);
      const [para, , texto] = correo.enviarDesdeWeb.mock.calls[0];
      expect(para).toBe('ana@correo.cl');
      expect(texto).toContain('https://inmocap.cl/confirmar?token=');
      expect(guardado.tokenConfirmacion).toBe(sha256(tokenDelCorreo()));
      expect(texto).not.toContain(guardado.tokenConfirmacion);
    });

    it('el nombre del registrante solo entra al saludo como una palabra (no sirve para mandar texto propio)', async () => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(null);
      await authService.registrarPropietario({ ...dto, nombre: 'Gana dinero en http://spam.example ya' });
      await esperarCorreos();
      const texto: string = correo.enviarDesdeWeb.mock.calls[0][2];
      expect(texto.startsWith('Hola Gana:')).toBe(true);
      expect(texto).not.toContain('spam');
    });

    it('correo de un propietario sin confirmar: actualiza sus datos y su token solo si sigue sin confirmar, y reenvía', async () => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(pendiente);
      await authService.registrarPropietario(dto);
      await esperarCorreos();

      expect(usuarios.save).not.toHaveBeenCalled();
      const [criterio, cambios] = usuarios.update.mock.calls[0];
      expect(criterio).toEqual({ id: 'u1', correoConfirmadoEn: expect.objectContaining({ _type: 'isNull' }) });
      expect(cambios).toMatchObject({ nombre: 'Ana Pérez', rut: '11111111-1', celular: '+56912345678' });
      expect(await bcrypt.compare(dto.contrasena, cambios.contrasena)).toBe(true);
      expect(cambios.tokenConfirmacion).toBe(sha256(tokenDelCorreo()));
    });

    it('si el propietario confirmó justo antes (update sin filas), no se envía un enlace nuevo', async () => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(pendiente);
      usuarios.update.mockResolvedValue({ affected: 0 });
      await authService.registrarPropietario(dto);
      await esperarCorreos();
      expect(correo.enviarDesdeWeb).not.toHaveBeenCalled();
    });

    it.each([
      ['un propietario confirmado', confirmada],
      ['una cuenta del personal', { ...confirmada, rol: { nombre: RolUsuario.ADMIN } }],
      ['una cuenta del personal aunque no tuviera el correo confirmado', { ...pendiente, rol: { nombre: RolUsuario.SECRETARIO } }],
      ['una cuenta desactivada', { ...pendiente, activo: false }],
    ])('correo de %s: no toca la cuenta y le avisa que ya tiene una', async (_caso, existente) => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(existente);
      await authService.registrarPropietario(dto);
      await esperarCorreos();

      expect(usuarios.save).not.toHaveBeenCalled();
      expect(usuarios.update).not.toHaveBeenCalled();
      const [para, asunto, texto] = correo.enviarDesdeWeb.mock.calls[0];
      expect(para).toBe('ana@correo.cl');
      expect(asunto).toMatch(/ya tienes una cuenta/i);
      expect(texto).not.toContain('Pérez');
      expect(texto).not.toMatch(/token=/);
    });

    it('RUT de otra cuenta: no crea nada y avisa al correo de esa cuenta, no a quien lo intenta', async () => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(null);
      usuarios.findOne.mockResolvedValue({ id: 'u9', correo: 'duena@correo.cl', nombre: 'Rosa' });
      await authService.registrarPropietario(dto);
      await esperarCorreos();

      expect(usuarios.findOne).toHaveBeenCalledWith({ where: { rut: '11111111-1' } });
      expect(usuarios.save).not.toHaveBeenCalled();
      expect(usuarios.update).not.toHaveBeenCalled();
      expect(correo.enviarDesdeWeb).toHaveBeenCalledTimes(1);
      const [para, , texto] = correo.enviarDesdeWeb.mock.calls[0];
      expect(para).toBe('duena@correo.cl');
      expect(texto).not.toContain('ana@correo.cl');
    });

    it('un registro simultáneo que choca con un índice único (23505) termina igual, sin error ni correo', async () => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(null);
      usuarios.save.mockRejectedValue(Object.assign(new QueryFailedError('INSERT', [], new Error('dup')), { code: '23505' }));
      await expect(authService.registrarPropietario(dto)).resolves.toBeUndefined();
      await esperarCorreos();
      expect(correo.enviarDesdeWeb).not.toHaveBeenCalled();
    });

    it('sin URL_SITIO el enlace usa el primer origen de CORS_ORIGINS', async () => {
      const otro = new AuthService(
        usuarioService as unknown as UsuarioService, jwtService, sesionesCerradas as unknown as Repository<SesionCerrada>,
        usuarios as unknown as Repository<Usuario>, rolService as unknown as RolService, correo as unknown as CorreoService,
        new ConfigService({ CORS_ORIGINS: 'https://inmocap.cl, https://www.inmocap.cl' }),
      );
      usuarioService.usuarioPorCorreo.mockResolvedValue(null);
      await otro.registrarPropietario(dto);
      await esperarCorreos();
      expect(correo.enviarDesdeWeb.mock.calls[0][2]).toContain('https://inmocap.cl/confirmar?token=');
    });
  });

  describe('confirmación del correo', () => {
    const TOKEN = 'a'.repeat(64);
    let hash: string;

    beforeEach(async () => {
      hash = await bcrypt.hash('Inmocap2026x', 4);
      usuarios.findOne.mockResolvedValue({ id: 'u1', contrasena: hash, tokenConfirmacionVence: new Date(Date.now() + 60_000) });
    });

    it('con el token y la contraseña correctos confirma y borra el token, solo si el token sigue siendo el mismo', async () => {
      await authService.confirmarCorreo({ token: TOKEN, contrasena: 'Inmocap2026x' });
      expect(usuarios.findOne.mock.calls[0][0].where).toEqual({ tokenConfirmacion: sha256(TOKEN) });
      const [criterio, cambios] = usuarios.update.mock.calls[0];
      expect(criterio).toEqual({ id: 'u1', tokenConfirmacion: sha256(TOKEN) });
      expect(cambios).toEqual({ correoConfirmadoEn: expect.any(Date), tokenConfirmacion: null, tokenConfirmacionVence: null });
    });

    it.each([
      ['token desconocido', () => usuarios.findOne.mockResolvedValue(null), 'Inmocap2026x'],
      ['token vencido', () => usuarios.findOne.mockResolvedValue({ id: 'u1', contrasena: hash, tokenConfirmacionVence: new Date(Date.now() - 1) }), 'Inmocap2026x'],
      ['contraseña distinta', () => undefined, 'OtraClave2026'],
      ['token reemplazado entre la lectura y la escritura', () => usuarios.update.mockResolvedValue({ affected: 0 }), 'Inmocap2026x'],
    ])('%s -> 400 genérico', async (_caso, preparar, contrasena) => {
      preparar();
      await expect(authService.confirmarCorreo({ token: TOKEN, contrasena })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('con token vencido o contraseña distinta no confirma nada', async () => {
      await authService.confirmarCorreo({ token: TOKEN, contrasena: 'OtraClave2026' }).catch(() => undefined);
      expect(usuarios.update).not.toHaveBeenCalled();
    });
  });

  describe('login de cuentas sin confirmar', () => {
    it('con la contraseña correcta -> 403 pidiendo confirmar; con una incorrecta sigue siendo 401', async () => {
      const hash = await bcrypt.hash('secreta123', 4);
      usuarioService.usuarioPorCorreo.mockResolvedValue({
        id: 'u1', correo: 'a@a.cl', contrasena: hash, activo: true, correoConfirmadoEn: null, rol: { nombre: RolUsuario.PROPIETARIO },
      });
      await expect(authService.loginUsuario({ correo: 'a@a.cl', contrasena: 'secreta123' })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(authService.loginUsuario({ correo: 'a@a.cl', contrasena: 'otra' })).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  it('la limpieza diaria borra las cuentas sin confirmar 7 días después de su último registro', async () => {
    await expect(authService.borrarSinConfirmar()).resolves.toBe(3);
    const { correoConfirmadoEn, consentimientoEn } = usuarios.delete.mock.calls[0][0];
    expect(correoConfirmadoEn).toMatchObject({ _type: 'isNull' });
    expect(consentimientoEn).toMatchObject({ _type: 'lessThan' });
    expect(Math.abs(consentimientoEn._value.getTime() - (Date.now() - 7 * 86_400_000))).toBeLessThan(5_000);
  });

  it('login correcto devuelve un token con sub, correo y rol', async () => {
    const hash = await bcrypt.hash('secreta123', 4);
    usuarioService.usuarioPorCorreo.mockResolvedValue({
      id: 'u1',
      correo: 'a@a.cl',
      contrasena: hash,
      activo: true,
      correoConfirmadoEn: new Date(),
      rol: { nombre: RolUsuario.ADMIN },
    });

    const res = await authService.loginUsuario({ correo: 'a@a.cl', contrasena: 'secreta123' });

    expect(res.usuario).toEqual({ id: 'u1', correo: 'a@a.cl', rol: 'ADMIN' });
    const payload = jwtService.verify(res.access_token);
    expect(payload).toMatchObject({ sub: 'u1', correo: 'a@a.cl', rol: 'ADMIN' });
    expect(res).not.toHaveProperty('usuario.contrasena');
  });

  it('login con el correo en otras mayúsculas entra, y el token lleva el correo guardado', async () => {
    const hash = await bcrypt.hash('secreta123', 4);
    // usuarioPorCorreo busca sin distinguir mayúsculas (ver usuario.service.spec.ts).
    usuarioService.usuarioPorCorreo.mockResolvedValue({
      id: 'u1', correo: 'maria@inmocap.cl', contrasena: hash, activo: true, correoConfirmadoEn: new Date(), rol: { nombre: RolUsuario.ADMIN },
    });

    const res = await authService.loginUsuario({ correo: 'Maria@Inmocap.CL', contrasena: 'secreta123' });

    expect(usuarioService.usuarioPorCorreo).toHaveBeenCalledWith('Maria@Inmocap.CL');
    expect(res.usuario.correo).toBe('maria@inmocap.cl');
    expect(jwtService.verify(res.access_token)).toMatchObject({ correo: 'maria@inmocap.cl' });
  });

  it('login con contraseña incorrecta lanza 401', async () => {
    const hash = await bcrypt.hash('secreta123', 4);
    usuarioService.usuarioPorCorreo.mockResolvedValue({
      id: 'u1', correo: 'a@a.cl', contrasena: hash, activo: true, correoConfirmadoEn: new Date(), rol: { nombre: 'ADMIN' },
    });

    await expect(
      authService.loginUsuario({ correo: 'a@a.cl', contrasena: 'otra' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('login de usuario desactivado lanza 401 aunque la contraseña sea correcta', async () => {
    const hash = await bcrypt.hash('secreta123', 4);
    usuarioService.usuarioPorCorreo.mockResolvedValue({
      id: 'u1', correo: 'a@a.cl', contrasena: hash, activo: false, rol: { nombre: 'ADMIN' },
    });

    await expect(
      authService.loginUsuario({ correo: 'a@a.cl', contrasena: 'secreta123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('login con correo inexistente lanza 401', async () => {
    usuarioService.usuarioPorCorreo.mockResolvedValue(null);
    await expect(
      authService.loginUsuario({ correo: 'x@x.cl', contrasena: 'algo' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  describe('bloqueo por cuenta', () => {
    let ahora: number;
    const fallar = (correo = 'a@a.cl', ip = '1.1.1.1') =>
      expect(authService.loginUsuario({ correo, contrasena: 'mala' }, ip)).rejects.toBeInstanceOf(UnauthorizedException);
    const entrar = (correo = 'a@a.cl', ip = '1.1.1.1') => authService.loginUsuario({ correo, contrasena: 'secreta123' }, ip);

    beforeEach(async () => {
      ahora = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => ahora);
      const hash = await bcrypt.hash('secreta123', 4);
      usuarioService.usuarioPorCorreo.mockResolvedValue({
        id: 'u1', correo: 'a@a.cl', contrasena: hash, activo: true, correoConfirmadoEn: new Date(), rol: { nombre: 'ADMIN' },
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it('tras 5 fallos bloquea la cuenta (429) aunque la contraseña sea correcta', async () => {
      for (let i = 0; i < MAX_INTENTOS_FALLIDOS; i++) await fallar();
      await expect(entrar()).rejects.toMatchObject({ status: 429 });
    });

    it('el bloqueo no distingue mayúsculas en el correo', async () => {
      for (let i = 0; i < MAX_INTENTOS_FALLIDOS; i++) await fallar('A@A.cl');
      await expect(entrar('a@a.cl')).rejects.toMatchObject({ status: 429 });
    });

    it('el bloqueo vence 15 minutos después del último fallo', async () => {
      for (let i = 0; i < MAX_INTENTOS_FALLIDOS; i++) await fallar();
      ahora += BLOQUEO_MS - 1;
      await expect(entrar()).rejects.toMatchObject({ status: 429 });
      ahora += 1;
      await expect(entrar()).resolves.toHaveProperty('access_token');
    });

    it('un login correcto reinicia el contador', async () => {
      for (let i = 0; i < MAX_INTENTOS_FALLIDOS - 1; i++) await fallar();
      await entrar();
      for (let i = 0; i < MAX_INTENTOS_FALLIDOS - 1; i++) await fallar();
      await expect(entrar()).resolves.toHaveProperty('access_token');
    });

    it('el bloqueo es por correo e IP: desde otra IP la cuenta sigue entrando', async () => {
      for (let i = 0; i < MAX_INTENTOS_FALLIDOS; i++) await fallar('a@a.cl', '6.6.6.6');
      await expect(entrar('a@a.cl', '6.6.6.6')).rejects.toMatchObject({ status: 429 });
      await expect(entrar('a@a.cl', '1.1.1.1')).resolves.toHaveProperty('access_token');
    });

    it('también cuenta correos inexistentes (no revela qué cuentas existen)', async () => {
      usuarioService.usuarioPorCorreo.mockResolvedValue(null);
      for (let i = 0; i < MAX_INTENTOS_FALLIDOS; i++) await fallar('nadie@x.cl');
      await expect(entrar('nadie@x.cl')).rejects.toMatchObject({ status: 429 });
    });
  });


  describe('cerrar sesión', () => {
    it('cada token lleva un jti distinto', async () => {
      const a = jwtService.decode(authService.emitirToken({ id: 'u1', correo: 'a@a.cl', rol: 'ADMIN' }).access_token);
      const b = jwtService.decode(authService.emitirToken({ id: 'u1', correo: 'a@a.cl', rol: 'ADMIN' }).access_token);
      expect(a.jti).toMatch(/^[0-9a-f-]{36}$/);
      expect(a.jti).not.toBe(b.jti);
    });

    it('anota el jti del token con su fecha de vencimiento', async () => {
      const token = authService.emitirToken({ id: 'u1', correo: 'a@a.cl', rol: 'ADMIN' }).access_token;
      const { jti, exp } = jwtService.decode(token);
      await authService.cerrarSesion(token);
      expect(sesionesCerradas.save).toHaveBeenCalledWith({ jti, venceEn: new Date(exp * 1000) });
    });

    it('sin token, con un token inválido o sin jti no anota nada', async () => {
      await authService.cerrarSesion(null);
      await authService.cerrarSesion('no-es-un-token');
      await authService.cerrarSesion(new JwtService({ secret: 'otra' }).sign({ sub: 'u1', jti: 'x' }));
      await authService.cerrarSesion(jwtService.sign({ sub: 'u1' }));
      expect(sesionesCerradas.save).not.toHaveBeenCalled();
    });

    it('la limpieza borra solo las sesiones ya vencidas', async () => {
      await expect(authService.limpiarSesionesCerradas()).resolves.toBe(2);
      const { venceEn } = sesionesCerradas.delete.mock.calls[0][0];
      expect(venceEn).toMatchObject({ _type: 'lessThan' });
      expect(Math.abs(venceEn._value.getTime() - Date.now())).toBeLessThan(5_000);
    });
  });
});
