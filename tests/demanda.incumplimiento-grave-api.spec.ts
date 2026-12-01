import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const session = { userId: 'usuario-qa', roles: ['admin'] };
  return {
    session,
    perm: vi.fn(),
    create: vi.fn(),
    find: vi.fn(),
    update: vi.fn(),
    findAbogado: vi.fn(),
    tx: vi.fn(),
    upsertDetails: vi.fn(),
    updateDetails: vi.fn(),
    deleteDetails: vi.fn(),
    deleteSolidarios: vi.fn(),
    createSolidarios: vi.fn(),
  };
});

vi.mock('@/lib/security/csrf', () => ({ exigirCsrf: vi.fn(async () => null) }));
vi.mock('@/lib/api-authz', () => ({
  requirePerm: mocks.perm,
  isElevated: (roles: string[]) => roles.includes('admin') || roles.includes('jefe_estudio'),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    demanda: { create: mocks.create, findUnique: mocks.find },
    abogado: { findFirst: mocks.findAbogado },
    $transaction: mocks.tx,
  },
}));

import { POST } from '../app/api/demandas/route';
import { GET, PUT } from '../app/api/demandas/[id]/route';

const contexto = { params: Promise.resolve({ id: '3' }) };
const causal = { motivoTermino: 'Despido', tipoDespido: 'Disciplinario', despidoDisciplinario: 'Incumplimiento Grave' };

function demandaValida() {
  return {
    nombres: 'Persona', apPaterno: 'Ejemplo', apMaterno: 'QA', run: '11111111-1',
    fechaNacimiento: '1990-01-10', nacionalidad: 'Chilena', correoElectronico: 'qa@example.com',
    estadoCivil: 'Soltera', domicilioParticular: 'Calle Uno',
    nombreRazonSocial: 'Empresa QA', rutRazonSocial: '76123456-7', domicilioRazonSocial: 'Calle Dos',
    naturalezaContrato: 'Indefinido', funciones: 'Analista', lugar: 'Antofagasta',
    jornada: 'Completa', registroAsistencia: true, formaPago: 'Transferencia',
    liquidacionSueldo: true, fuero: 'No', ...causal,
  };
}

function peticion(metodo: 'POST' | 'PUT', payload: unknown): Request {
  return new Request('http://localhost:3003/api/demandas', {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function existente(overrides: Record<string, unknown> = {}) {
  return {
    id: 3, usuarioId: 'usuario-qa', ...causal,
    abogadoPatrocinanteId: null,
    demandadoSolidario: [], incumplimientoGrave: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.roles = ['admin'];
  mocks.perm.mockImplementation(async () => ({ session: mocks.session }));
  mocks.create.mockImplementation(async ({ data }) => ({ id: 10, ...data, demandadoSolidario: [], incumplimientoGrave: data.incumplimientoGrave?.create ?? null }));
  mocks.find.mockResolvedValue(existente());
  mocks.update.mockResolvedValue(existente());
  mocks.findAbogado.mockResolvedValue({ id: 'abogado-qa' });
  mocks.upsertDetails.mockResolvedValue({});
  mocks.updateDetails.mockResolvedValue({ count: 1 });
  mocks.deleteDetails.mockResolvedValue({ count: 1 });
  mocks.deleteSolidarios.mockResolvedValue({ count: 0 });
  mocks.createSolidarios.mockResolvedValue({ count: 0 });
  mocks.tx.mockImplementation(async (callback) => callback({
    demanda: { findUnique: mocks.find, update: mocks.update },
    abogado: { findFirst: mocks.findAbogado },
    demandadoSolidario: { deleteMany: mocks.deleteSolidarios, createMany: mocks.createSolidarios },
    demandaIncumplimientoGrave: {
      upsert: mocks.upsertDetails,
      updateMany: mocks.updateDetails,
      deleteMany: mocks.deleteDetails,
    },
  }));
});

describe('API antecedentes incumplimiento grave: operaciones con Prisma simulado', () => {
  it('POST crea antecedentes de manera anidada con la demanda', async () => {
    const r = await POST(peticion('POST', {
      ...demandaValida(),
      incumplimientoGrave: { hechosImputados: '  Hecho que consta en carta.  ', fechaCartaDespido: '2026-11-24' },
    }));
    expect(r.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        incumplimientoGrave: {
          create: expect.objectContaining({
            hechosImputados: 'Hecho que consta en carta.',
            fechaCartaDespido: new Date('2026-11-24T00:00:00.000Z'),
          }),
        },
      }),
      include: expect.objectContaining({ incumplimientoGrave: true }),
    }));
  });

  it('POST heredado sin antecedentes mantiene compatibilidad', async () => {
    const r = await POST(peticion('POST', demandaValida()));
    expect(r.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ incumplimientoGrave: undefined }),
    }));
  });

  it('POST rechaza antecedentes para otra causal', async () => {
    const r = await POST(peticion('POST', {
      ...demandaValida(), tipoDespido: 'Necesidades de la Empresa',
      incumplimientoGrave: { hechosImputados: 'Hecho ajeno' },
    }));
    expect(r.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('POST rechaza fechas o campos no autorizados sin persistir', async () => {
    const r = await POST(peticion('POST', {
      ...demandaValida(), incumplimientoGrave: { fechaCartaDespido: '2026-02-30', noAutorizado: 'x' },
    }));
    expect(r.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('GET autorizado devuelve antecedentes de la demanda consultada', async () => {
    mocks.find.mockResolvedValue(existente({ incumplimientoGrave: { hechosImputados: 'Hecho QA' } }));
    const r = await GET(new Request('http://localhost:3003/api/demandas/3'), contexto);
    expect(r.status).toBe(200);
    expect((await r.json()).incumplimientoGrave.hechosImputados).toBe('Hecho QA');
    expect(mocks.find).toHaveBeenCalledWith(expect.objectContaining({ include: expect.objectContaining({ incumplimientoGrave: true }) }));
  });

  it('GET deniega detalles de demanda ajena para usuario no elevado', async () => {
    mocks.session.roles = ['abogado_redactor'];
    mocks.find.mockResolvedValue(existente({ usuarioId: 'otro-usuario', incumplimientoGrave: { hechosImputados: 'Privado' } }));
    const r = await GET(new Request('http://localhost:3003/api/demandas/3'), contexto);
    expect(r.status).toBe(403);
  });

  it('PUT con datos parciales utiliza upsert sin eliminar campos omitidos', async () => {
    const r = await PUT(peticion('PUT', {
      incumplimientoGrave: { descargosTrabajador: '  Mi versión.  ' },
    }), contexto);
    expect(r.status).toBe(200);
    expect(mocks.upsertDetails).toHaveBeenCalledWith(expect.objectContaining({
      where: { demandaId: 3 },
      update: { descargosTrabajador: 'Mi versión.' },
      create: { demandaId: 3, descargosTrabajador: 'Mi versión.' },
    }));
    expect(mocks.deleteDetails).not.toHaveBeenCalled();
  });

  it('PUT sin objeto de antecedentes conserva la relación existente', async () => {
    mocks.find.mockResolvedValue(existente({ incumplimientoGrave: { hechosImputados: 'Persistente' } }));
    const r = await PUT(peticion('PUT', { funciones: 'Función nueva' }), contexto);
    expect(r.status).toBe(200);
    expect(mocks.upsertDetails).not.toHaveBeenCalled();
    expect(mocks.updateDetails).not.toHaveBeenCalled();
    expect(mocks.deleteDetails).not.toHaveBeenCalled();
  });

  it('PUT permite limpiar un campo con null sin crear filas vacías', async () => {
    const r = await PUT(peticion('PUT', { incumplimientoGrave: { hechosImputados: null } }), contexto);
    expect(r.status).toBe(200);
    expect(mocks.updateDetails).toHaveBeenCalledWith({
      where: { demandaId: 3 }, data: { hechosImputados: null },
    });
    expect(mocks.upsertDetails).not.toHaveBeenCalled();
  });

  it('PUT rechaza antecedentes cuando la causal efectiva es distinta', async () => {
    const r = await PUT(peticion('PUT', {
      tipoDespido: 'Necesidades de la Empresa',
      incumplimientoGrave: { descargosTrabajador: 'No corresponde' },
    }), contexto);
    expect(r.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.upsertDetails).not.toHaveBeenCalled();
  });

  it('PUT impide cambiar de causal dejando antecedentes huérfanos', async () => {
    mocks.find.mockResolvedValue(existente({ incumplimientoGrave: { hechosImputados: 'Existentes' } }));
    const r = await PUT(peticion('PUT', { tipoDespido: 'Necesidades de la Empresa' }), contexto);
    expect(r.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.deleteDetails).not.toHaveBeenCalled();
  });

  it('PUT permite cambio de causal con eliminación explícita de antecedentes', async () => {
    mocks.find.mockResolvedValue(existente({ incumplimientoGrave: { hechosImputados: 'Existentes' } }));
    const r = await PUT(peticion('PUT', {
      tipoDespido: 'Necesidades de la Empresa', incumplimientoGrave: null,
    }), contexto);
    expect(r.status).toBe(200);
    expect(mocks.deleteDetails).toHaveBeenCalledWith({ where: { demandaId: 3 } });
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ tipoDespido: 'Necesidades de la Empresa' }),
    }));
  });
});

describe('PUT /api/demandas/:id: casos positivos de materias', () => {
  const casos = [
    {
      nombre: 'incorpora una materia válida',
      iniciales: [],
      payload: {
        materias: ['Despido Injustificado'],
      },
      esperadas: ['Despido Injustificado'],
      modificaMaterias: true,
    },
    {
      nombre: 'actualiza con varias materias válidas',
      iniciales: ['Despido Injustificado'],
      payload: {
        materias: [
          'Despido Injustificado',
          'Cobro de Prestaciones',
        ],
      },
      esperadas: [
        'Despido Injustificado',
        'Cobro de Prestaciones',
      ],
      modificaMaterias: true,
    },
    {
      nombre: 'conserva materias en una actualización parcial',
      iniciales: ['Despido Injustificado'],
      payload: {
        funciones: 'Funciones actualizadas QA',
      },
      esperadas: ['Despido Injustificado'],
      modificaMaterias: false,
    },
    {
      nombre: 'conserva materias vacías en una demanda inicial',
      iniciales: [],
      payload: {
        funciones: 'Funciones actualizadas QA',
      },
      esperadas: [],
      modificaMaterias: false,
    },
  ];

  for (const caso of casos) {
    it(caso.nombre, async () => {
      let registro = existente({
        materias: [...caso.iniciales],
        funciones: 'Funciones originales QA',
      });

      // Persistencia simulada exclusivamente en memoria.
      mocks.find.mockImplementation(
        async () => registro
      );

      mocks.update.mockImplementation(
        async ({ data }) => {
          registro = {
            ...registro,
            ...data,
          };

          return registro;
        }
      );

      const response = await PUT(
        peticion('PUT', caso.payload),
        contexto
      );

      expect(response.status).toBe(200);

      expect(mocks.perm).toHaveBeenCalledWith(
        'updateDemanda'
      );

      expect(mocks.tx).toHaveBeenCalledTimes(1);

      expect(mocks.update).toHaveBeenCalledTimes(1);

      expect(mocks.update).toHaveBeenCalledWith({
        where: { id: 3 },
        data: caso.payload,
      });

      const datosActualizados =
        mocks.update.mock.calls[0][0].data;

      if (caso.modificaMaterias) {
        expect(datosActualizados.materias)
          .toEqual(caso.esperadas);
      } else {
        expect(datosActualizados)
          .not.toHaveProperty('materias');
      }

      expect(registro).toMatchObject({
        materias: caso.esperadas,
      });

      expect(await response.json()).toMatchObject({
        id: 3,
        materias: caso.esperadas,
      });

      // No alterar relaciones que no fueron solicitadas.
      expect(mocks.upsertDetails).not.toHaveBeenCalled();
      expect(mocks.updateDetails).not.toHaveBeenCalled();
      expect(mocks.deleteDetails).not.toHaveBeenCalled();
      expect(mocks.deleteSolidarios).not.toHaveBeenCalled();
      expect(mocks.createSolidarios).not.toHaveBeenCalled();
    });
  }
});
