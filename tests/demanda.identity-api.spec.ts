import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  perm: vi.fn(), csrf: vi.fn(), create: vi.fn(), find: vi.fn(),
  update: vi.fn(), tx: vi.fn(), deleteSolidarios: vi.fn(), createSolidarios: vi.fn(),
}));
vi.mock('@/lib/security/csrf', () => ({ exigirCsrf: mocks.csrf }));
vi.mock('@/lib/api-authz', () => ({ requirePerm: mocks.perm, isElevated: () => true }));
vi.mock('@/lib/prisma', () => ({ prisma: {
  demanda: { create: mocks.create }, $transaction: mocks.tx,
} }));

import { POST } from '../app/api/demandas/route';
import { PUT } from '../app/api/demandas/[id]/route';

const base = () => ({
  nombres: 'Persona', apPaterno: 'Ejemplo', apMaterno: 'QA',
  run: '123456785', fechaNacimiento: '1990-01-10', nacionalidad: 'Chilena',
  correoElectronico: 'qa@example.com', estadoCivil: 'Soltera', domicilioParticular: 'Calle Uno',
  nombreRazonSocial: 'Empresa QA', rutRazonSocial: '761234560', domicilioRazonSocial: 'Calle Dos',
  naturalezaContrato: 'Indefinido', funciones: 'Analista', lugar: 'Antofagasta',
  jornada: 'Completa', registroAsistencia: true, formaPago: 'Transferencia',
  liquidacionSueldo: true, fuero: 'No', motivoTermino: 'Renuncia',
});
const solidario = () => ({
  nombreRazonSocial: 'Empresa solidaria QA', rut: '761234560', domicilio: 'Calle Tres',
  representanteLegal: 'Persona QA', runRepresentanteLegal: '6000000-k',
});
const normalizado = { run: '12.345.678-5', rutRazonSocial: '76.123.456-0', runRepresentanteLegal: '6.000.000-K' };
const solidarioNormalizado = { ...solidario(), rut: '76.123.456-0', runRepresentanteLegal: '6.000.000-K' };
const identidad = () => ({ run: '123456785', rutRazonSocial: '761234560', runRepresentanteLegal: '6000000-k', demandadoSols: [solidario()] });
const context = () => ({ params: Promise.resolve({ id: '3' }) });
const request = (method: 'POST' | 'PUT', payload: unknown) => new Request(
  `http://localhost:3003/api/demandas${method === 'PUT' ? '/3' : ''}`,
  { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) },
);
const post = (extra: Record<string, unknown>) => POST(request('POST', { ...base(), ...extra }));
const put = (payload: unknown) => PUT(request('PUT', payload), context());

beforeEach(() => {
  vi.resetAllMocks();
  mocks.perm.mockResolvedValue({ session: { userId: 'usuario-qa', roles: ['admin'] } });
  mocks.csrf.mockResolvedValue(null);
  const existing = { id: 3, usuarioId: 'usuario-qa', motivoTermino: 'Renuncia', incumplimientoGrave: null, demandadoSolidario: [solidarioNormalizado] };
  mocks.find.mockResolvedValue(existing);
  mocks.update.mockResolvedValue(existing);
  mocks.create.mockImplementation(async ({ data }) => ({ id: 10, ...data, demandadoSolidario: data.demandadoSolidario?.create ?? [] }));
  mocks.deleteSolidarios.mockResolvedValue({ count: 1 });
  mocks.createSolidarios.mockResolvedValue({ count: 1 });
  mocks.tx.mockImplementation(async (callback) => callback({
    demanda: { findUnique: mocks.find, update: mocks.update },
    demandadoSolidario: { deleteMany: mocks.deleteSolidarios, createMany: mocks.createSolidarios },
  }));
});

function noWrites() {
  for (const write of [mocks.create, mocks.update, mocks.deleteSolidarios, mocks.createSolidarios, mocks.tx]) {
    expect(write).not.toHaveBeenCalled();
  }
}

describe('API de demandas: documentos de identidad', () => {
  it('POST normaliza los cinco identificadores antes de crear', async () => {
    expect((await post(identidad())).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      ...normalizado, usuarioId: 'usuario-qa', demandadoSolidario: { create: [solidarioNormalizado] },
    }) }));
  });
  it('PUT normaliza los cinco identificadores antes de actualizar', async () => {
    expect((await put(identidad())).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: 3 }, data: normalizado });
    expect(mocks.deleteSolidarios).toHaveBeenCalledWith({ where: { demandaId: 3 } });
    expect(mocks.createSolidarios).toHaveBeenCalledWith({ data: [{ demandaId: 3, ...solidarioNormalizado }], skipDuplicates: true });
  });
  it('POST conserva documento extranjero del demandante', async () => {
    expect((await post({ run: 'ab-12345' })).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ run: 'ab-12345' }) }));
  });
  it('PUT conserva documento extranjero del demandante', async () => {
    expect((await put({ run: 'ab-12345' })).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { run: 'ab-12345' } });
  });
  it.each(['run', 'rutRazonSocial', 'runRepresentanteLegal'])('rechaza DV incorrecto en %s sin escrituras', async (field) => {
    const extra = { [field]: '12.345.678-9' };
    expect((await post(extra)).status).toBe(400);
    expect((await put(extra)).status).toBe(400);
    noWrites();
  });
  it.each(['rutRazonSocial', 'runRepresentanteLegal'])('rechaza pasaporte en %s', async (field) => {
    const extra = { [field]: 'AB1234567' };
    expect((await post(extra)).status).toBe(400);
    expect((await put(extra)).status).toBe(400);
    noWrites();
  });
  it.each(['rut', 'runRepresentanteLegal'])('protege solidarios ante %s invalido', async (field) => {
    for (const invalid of ['', '12.345.678-9', 'AB1234567']) {
      const extra = { demandadoSols: [{ ...solidario(), [field]: invalid }] };
      expect((await post(extra)).status).toBe(400);
      expect((await put(extra)).status).toBe(400);
      noWrites();
    }
  });
  it.each([null, {}, Array.from({ length: 21 }, solidario)])('rechaza lista de solidarios invalida: %j', async (demandadoSols) => {
    expect((await post({ demandadoSols })).status).toBe(400);
    expect((await put({ demandadoSols })).status).toBe(400);
    noWrites();
  });
  it.each(['', null, '  '])('permite representante principal opcional: %j', async (runRepresentanteLegal) => {
    expect((await post({ runRepresentanteLegal })).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ runRepresentanteLegal: null }) }));
    expect((await put({ runRepresentanteLegal })).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { runRepresentanteLegal: null } });
  });
  it.each([{}, [], 123456785, true, null, ''])('rechaza documento obligatorio incorrecto: %j', async (run) => {
    expect((await post({ run })).status).toBe(400);
    expect((await put({ run })).status).toBe(400);
    noWrites();
  });
  it('PUT parcial conserva identificadores y solidarios omitidos', async () => {
    expect((await put({ funciones: 'Funciones QA nuevas' })).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { funciones: 'Funciones QA nuevas' } });
    expect(mocks.deleteSolidarios).not.toHaveBeenCalled();
    expect(mocks.createSolidarios).not.toHaveBeenCalled();
  });
  it('PUT permite eliminar solidarios explicitamente con lista vacia', async () => {
    expect((await put({ demandadoSols: [] })).status).toBe(200);
    expect(mocks.deleteSolidarios).toHaveBeenCalledWith({ where: { demandaId: 3 } });
    expect(mocks.createSolidarios).not.toHaveBeenCalled();
  });
  it('POST y PUT respetan denegacion de permisos', async () => {
    mocks.perm.mockImplementation(async () => ({ error: new Response(null, { status: 403 }) }));
    expect((await post({})).status).toBe(403);
    expect((await put(identidad())).status).toBe(403);
    expect(mocks.csrf).not.toHaveBeenCalled();
    noWrites();
  });
  it('POST y PUT respetan rechazo CSRF', async () => {
    mocks.csrf.mockImplementation(async () => new Response(null, { status: 403 }));
    expect((await post({})).status).toBe(403);
    expect((await put(identidad())).status).toBe(403);
    noWrites();
  });
});
