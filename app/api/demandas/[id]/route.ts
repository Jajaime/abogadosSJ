import { NextResponse } from 'next/server';
import { demandaIdentityUpdateSchema } from '@/types/demanda.schema';
import { exigirCsrf } from '@/lib/security/csrf';
import { abogadoPatrocinanteIdSchema } from '@/lib/abogados/asignacion';
import {
  esCasoIncumplimientoGrave,
  incumplimientoGravePayloadSchema,
  tieneAntecedentesInformados,
} from '@/lib/demandas/incumplimientoGravePayload';

import { requirePerm, isElevated } from '@/lib/api-authz';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';

/* Helpers */
const strFrom = (v: any): string => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && typeof v.name === 'string') return v.name;
  return String(v);
};
const dateFrom = (v: any): Date | null => {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};
const numOrNull = (v: any): number | null => {
  if (v === '' || v == null) return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};
const boolNormalize = (v: any): boolean => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return ['si', 'sí', 'true', '1', 'on', 'yes'].includes(s);
  }
  return Boolean(v);
};

const toResponsePayload = (demanda: any) => ({
  ...demanda,
  representanteLegal: demanda.representanteLegal ?? '',
  runRepresentanteLegal: demanda.runRepresentanteLegal ?? '',
  demandadoSols: Array.isArray(demanda.demandadoSolidario)
    ? demanda.demandadoSolidario.map((d: any) => ({
        id: d.id,
        nombreRazonSocial: d.nombreRazonSocial,
        rut: d.rut,
        domicilio: d.domicilio,
        representanteLegal: d.representanteLegal,
        runRepresentanteLegal: d.runRepresentanteLegal,
      }))
    : [],
});

/** GET /api/demandas/:id */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requirePerm('listDemandas'); // 👈 permiso de lectura
  if (error) return error;

  try {
    const { id: idStr } = await ctx.params;
    const id = Number(idStr);
    if (Number.isNaN(id)) {
      return NextResponse.json({ error: 'ID inválido' }, { status: 400 });
    }

    const demanda = await prisma.demanda.findUnique({
      where: { id },
      include: { demandadoSolidario: true, incumplimientoGrave: true },
    });
    if (!demanda) {
      return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    }

    // 👇 redactor solo puede ver si es suya
    if (!isElevated(session.roles) && demanda.usuarioId !== session.userId) {
      return NextResponse.json({ error: 'Prohibido' }, { status: 403 });
    }

    return NextResponse.json(toResponsePayload(demanda), { status: 200 });
  } catch (e) {
    console.error('Error al obtener demanda:', e);
    return NextResponse.json({ error: 'Error al obtener demanda' }, { status: 500 });
  }
}

/** PUT /api/demandas/:id */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requirePerm('updateDemanda'); // 👈 solo admin/jefe_estudio
  if (error) return error;

  const csrfError = await exigirCsrf(req);
  if (csrfError) return csrfError;

  try {
    const { id: idStr } = await ctx.params;
    const id = Number(idStr);
    if (Number.isNaN(id)) {
      return NextResponse.json({ error: 'ID inválido' }, { status: 400 });
    }

    // admin/jefe_estudio pueden editar cualquiera; (abogado_redactor no llega acá por permiso)
    const data = await req.json();

    // Impedir que una edición enviada a la API deje las materias vacías.
    // Las actualizaciones parciales que omiten el campo se mantienen.
    if (
      Object.prototype.hasOwnProperty.call(data ?? {}, 'materias') &&
      (
        !Array.isArray(data.materias) ||
        data.materias.length === 0 ||
        !data.materias.every(
          (materia: unknown) =>
            typeof materia === 'string' &&
            materia.trim().length > 0
        )
      )
    ) {
      return NextResponse.json(
        {
          error: 'Debe seleccionar al menos una materia.',
          code: 'DEMANDA_MATERIAS_REQUIRED',
        },
        { status: 422 }
      );
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return NextResponse.json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON.' }, { status: 400 });
    }
    const identity = demandaIdentityUpdateSchema.safeParse(data);
    if (!identity.success) {
      return NextResponse.json({
        error: identity.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
      }, { status: 400 });
    }
    const tieneCampoIncumplimiento = Object.prototype.hasOwnProperty.call(data, 'incumplimientoGrave');
    let antecedentes: ReturnType<typeof incumplimientoGravePayloadSchema.parse> | null | undefined;
    if (tieneCampoIncumplimiento) {
      if (data.incumplimientoGrave === null) {
        antecedentes = null; // eliminación explícita de toda la ficha
      } else {
        const analisis = incumplimientoGravePayloadSchema.safeParse(data.incumplimientoGrave);
        if (!analisis.success) {
          return NextResponse.json({
            error: analisis.error.issues.map((issue) => issue.message).join('; '),
          }, { status: 400 });
        }
        antecedentes = analisis.data;
      }
    }
    const updateData: any = {};

    if (Object.prototype.hasOwnProperty.call(data, 'abogadoPatrocinanteId')) {
      const parsedAbogado = abogadoPatrocinanteIdSchema.safeParse(data.abogadoPatrocinanteId);
      if (!parsedAbogado.success) {
        return NextResponse.json({ error: 'Identificador de abogado inválido.' }, { status: 400 });
      }
      updateData.abogadoPatrocinanteId = parsedAbogado.data;
    }

    const setIfString = (key: string, val: any) => {
      if (val !== undefined) updateData[key] = strFrom(val);
    };
    const setIfDate = (key: string, val: any) => {
      if (val !== undefined) {
        const d = dateFrom(val);
        if (!d) throw new Error(`Fecha inválida en '${key}'`);
        updateData[key] = d;
      }
    };
    const setIfNumber = (key: string, val: any) => {
      if (val !== undefined) updateData[key] = numOrNull(val) ?? undefined;
    };
    const setIfBool = (key: string, val: any) => {
      if (val !== undefined) updateData[key] = boolNormalize(val);
    };
    const setIfStringArray = (key: string, val: any) => {
      if (val !== undefined) updateData[key] = Array.isArray(val) ? val.map(strFrom) : [];
    };

    // Cliente
    setIfString('nombres', data.nombres);
    setIfString('apPaterno', data.apPaterno);
    setIfString('apMaterno', data.apMaterno);
    setIfString('run', identity.data.run);
    setIfString('nacionalidad', data.nacionalidad);
    setIfString('estadoCivil', data.estadoCivil);
    setIfDate('fechaNacimiento', data.fechaNacimiento);
    setIfString('correoElectronico', data.correoElectronico);
    setIfString('domicilioParticular', data.domicilioParticular);

    // Demandado principal
    setIfString('nombreRazonSocial', data.nombreRazonSocial);
    setIfString('rutRazonSocial', identity.data.rutRazonSocial);
    setIfString('domicilioRazonSocial', data.domicilioRazonSocial);
    if (data.representanteLegal !== undefined) {
      updateData.representanteLegal = data.representanteLegal ? strFrom(data.representanteLegal) : null;
    }
    if (data.runRepresentanteLegal !== undefined) {
      updateData.runRepresentanteLegal = identity.data.runRepresentanteLegal ?? null;
    }

    // Relación laboral
    setIfDate('fechaInicioRelacionLaboral', data.fechaInicioRelacionLaboral);
    setIfString('naturalezaContrato', data.naturalezaContrato);
    setIfString('funciones', data.funciones);
    setIfString('lugar', data.lugar);
    setIfString('jornada', data.jornada);
    if (data.otraJornada !== undefined) updateData.otraJornada = data.otraJornada ? strFrom(data.otraJornada) : null;
    setIfBool('registroAsistencia', data.registroAsistencia);
    setIfNumber('remuneracion', data.remuneracion);
    setIfString('formaPago', data.formaPago);
    setIfBool('liquidacionSueldo', data.liquidacionSueldo);
    setIfStringArray('cotizacionSalud', data.cotizacionSalud);
    setIfStringArray('cotizacionAfp', data.cotizacionAfp);
    setIfStringArray('cotizacionAfc', data.cotizacionAfc);
    setIfNumber('vacaciones', data.vacaciones);
    setIfString('fuero', data.fuero);

    // Término relación
    setIfDate('fechaTerminoRelaLaboral', data.fechaTerminoRelaLaboral);
    setIfString('motivoTermino', data.motivoTermino);
    setIfString('tipoDespido', data.tipoDespido);
    setIfString('despidoDisciplinario', data.despidoDisciplinario);
    if (data.otroDespidoDisciplinario !== undefined)
      updateData.otroDespidoDisciplinario = data.otroDespidoDisciplinario ? strFrom(data.otroDespidoDisciplinario) : null;
    setIfBool('anosServicios', data.anosServicios);
    setIfBool('mesAviso', data.mesAviso);
    setIfBool('finiquito', data.finiquito);

    setIfStringArray('prestacionesAdeudadas', data.prestacionesAdeudadas);
    setIfStringArray('materias', data.materias);

    const updated = await prisma.$transaction(async (tx) => {
      // valida existencia
      const exists = await tx.demanda.findUnique({
        where: { id }, include: { incumplimientoGrave: true },
      });
      if (!exists) return null;

      const causalFinal = { ...exists, ...updateData };
      const causalEsGrave = esCasoIncumplimientoGrave(causalFinal);
      if (tieneCampoIncumplimiento && antecedentes !== null && !causalEsGrave) {
        throw new Error('INCUMPLIMIENTO_CAUSAL_INCOMPATIBLE');
      }
      if (!causalEsGrave && exists.incumplimientoGrave && antecedentes !== null) {
        throw new Error('INCUMPLIMIENTO_CAMBIO_CAUSAL_PENDIENTE_LIMPIEZA');
      }

      // Conservar una asignación histórica a abogado inactivo es válido;
      // seleccionar uno inactivo como nueva asignación no lo es.
      if (updateData.abogadoPatrocinanteId &&
          updateData.abogadoPatrocinanteId !== exists.abogadoPatrocinanteId) {
        const abogadoActivo = await tx.abogado.findFirst({
          where: { id: updateData.abogadoPatrocinanteId, activo: true },
          select: { id: true },
        });
        if (!abogadoActivo) {
          throw new Error('ABOGADO_INACTIVO_O_INEXISTENTE');
        }
      }

      if (Object.keys(updateData).length > 0) {
        await tx.demanda.update({ where: { id }, data: updateData });
      }

      // Los campos omitidos se conservan. null explícito elimina la ficha.
      if (tieneCampoIncumplimiento) {
        if (antecedentes === null) {
          await tx.demandaIncumplimientoGrave.deleteMany({ where: { demandaId: id } });
        } else if (antecedentes && Object.keys(antecedentes).length > 0) {
          if (tieneAntecedentesInformados(antecedentes)) {
            await tx.demandaIncumplimientoGrave.upsert({
              where: { demandaId: id },
              update: antecedentes,
              create: { demandaId: id, ...antecedentes },
            });
          } else {
            await tx.demandaIncumplimientoGrave.updateMany({
              where: { demandaId: id }, data: antecedentes,
            });
          }
        }
      }

      // reemplazo de demandadoSolidario si viene
      if (identity.data.demandadoSols !== undefined) {
        await tx.demandadoSolidario.deleteMany({ where: { demandaId: id } });
        if (identity.data.demandadoSols.length > 0) {
          await tx.demandadoSolidario.createMany({
            data: identity.data.demandadoSols.map((d) => ({
              demandaId: id,
              nombreRazonSocial: d.nombreRazonSocial,
              rut: d.rut,
              domicilio: d.domicilio,
              representanteLegal: d.representanteLegal,
              runRepresentanteLegal: d.runRepresentanteLegal,
            })),
            skipDuplicates: true,
          });
        }
      }

      return tx.demanda.findUnique({
        where: { id }, include: { demandadoSolidario: true, incumplimientoGrave: true },
      });
    });

    if (!updated) {
      return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    }

    return NextResponse.json(toResponsePayload(updated), { status: 200 });
  } catch (error: any) {
    if (error instanceof Error && error.message === 'ABOGADO_INACTIVO_O_INEXISTENTE') {
      return NextResponse.json(
        { error: 'El abogado patrocinante no existe o está inactivo.' },
        { status: 422 }
      );
    }
    if (error instanceof Error && error.message === 'INCUMPLIMIENTO_CAUSAL_INCOMPATIBLE') {
      return NextResponse.json({ error: 'Los antecedentes requieren la causal Incumplimiento Grave.' }, { status: 422 });
    }
    if (error instanceof Error && error.message === 'INCUMPLIMIENTO_CAMBIO_CAUSAL_PENDIENTE_LIMPIEZA') {
      return NextResponse.json({ error: 'Para cambiar la causal, elimine explícitamente la ficha de incumplimiento grave (incumplimientoGrave: null).' }, { status: 409 });
    }
    if (typeof error?.message === 'string' && error.message.startsWith('Fecha inválida')) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error?.code === 'P2002') {
      return NextResponse.json({ error: 'RUN o correo ya existen (violación de unicidad).' }, { status: 409 });
    }
    console.error('Error al actualizar demanda:', error);
    return NextResponse.json({ error: 'Error al actualizar demanda' }, { status: 500 });
  }
}

/** DELETE /api/demandas/:id */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { error } = await requirePerm('deleteDemanda'); // 👈 solo admin
  if (error) return error;

  const csrfError = await exigirCsrf(_req);
  if (csrfError) return csrfError;

  try {
    const { id: idStr } = await ctx.params;
    const id = Number(idStr);
    if (Number.isNaN(id)) {
      return NextResponse.json({ error: 'ID inválido' }, { status: 400 });
    }

    await prisma.demanda.delete({ where: { id } });
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error: any) {
    if (error?.code === 'P2025') {
      return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    }
    console.error('Error al eliminar demanda:', error);
    return NextResponse.json({ error: 'Error al eliminar demanda' }, { status: 500 });
  }
}
