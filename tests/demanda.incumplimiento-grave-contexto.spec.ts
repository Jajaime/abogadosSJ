import { describe, expect, it } from 'vitest';
import { buildDemandaDocument } from '../lib/documents/demanda/buildDemandaDocument';
import { construirContextoIncumplimientoGrave } from '../lib/documents/demanda/clauses/despido/disciplinario/incumplimientoGraveContexto';

const construir = (
  ficha?: Record<string, unknown> | null,
  causal = 'Incumplimiento Grave'
) =>
  buildDemandaDocument({
    demanda: {
      motivoTermino: 'Despido',
      tipoDespido: 'Disciplinario',
      despidoDisciplinario: causal,
    },
    demandaFmt: {},
    incumplimientoGrave: ficha,
  });

const secciones = (
  ficha?: Record<string, unknown> | null,
  causal?: string
) => {
  const resultado = construir(ficha, causal);
  expect(resultado.ok).toBe(true);
  return resultado.clauseResult!.sections;
};

describe('QA-DOCX-5.7.3D2: redacción contextual', () => {
  it('mantiene los hechos generales sin ficha', () => {
    const hechos = secciones(null).hechos.join(' ');

    expect(hechos).toContain('La parte demandante controvierte');
    expect(hechos).not.toMatch(
      /carta de despido|bono trimestral|26 de septiembre de 2025/i
    );
  });

  it('incorpora los ocho campos registrados', () => {
    const partes = secciones({
      fechaCartaDespido: new Date('2026-11-10T00:00:00.000Z'),
      fechaRecepcionCarta: '2026-11-12T00:00:00.000Z',
      medioComunicacion: 'Correo electrónico',
      fechaHechoImputado: '2026-11-09',
      hechosImputados: 'Se le imputa un retraso.',
      descargosTrabajador: 'Niega el retraso.',
      antecedentesRespaldo: 'Registro de asistencia.',
      observacionesComunicacion: 'Revisar contenido de carta.',
    });

    const hechos = partes.hechos.join(' ');

    for (const fragmento of [
      '10 de noviembre de 2026',
      '12 de noviembre de 2026',
      '9 de noviembre de 2026',
      'Correo electrónico',
      'Se le imputa un retraso.',
      'Niega el retraso.',
      'Registro de asistencia.',
      'Revisar contenido de carta.',
    ]) {
      expect(hechos).toContain(fragmento);
    }

    expect(hechos).toContain(
      'Hechos atribuidos al trabajador por el empleador'
    );

    expect(partes.derecho.join(' ')).toContain(
      'su sola descripción no demuestra'
    );
  });

  it('omite fechas y antecedentes inexistentes', () => {
    const hechos = secciones({
      hechosImputados: 'Imputación aislada',
    }).hechos.join(' ');

    expect(hechos).toContain('Imputación aislada');

    expect(hechos).not.toMatch(
      /Fecha informada de la carta|Fecha de recepción|Medio de comunicación|descargos atribuidos/i
    );
  });

  it('ignora fechas inválidas', () => {
    const resultado = construirContextoIncumplimientoGrave({
      fechaHechoImputado: '2026-02-30',
    });

    expect(resultado.hechos).toEqual([]);
    expect(resultado.derecho).toEqual([]);
  });

  it('conserva saltos de línea en los relatos', () => {
    const hechos: string[] = secciones({
      hechosImputados: 'Primer punto\r\nSegundo punto',
    }).hechos;

    expect(hechos.some((p) =>
      p.includes('«Primer punto»')
    )).toBe(true);

    expect(hechos.some((p) =>
      p.includes('«Segundo punto»')
    )).toBe(true);
  });

  it('descarta campos vacíos y tipos inesperados', () => {
    const resultado = construirContextoIncumplimientoGrave({
      medioComunicacion: '  ',
      hechosImputados: ['texto indebido'],
      descargosTrabajador: 42,
      fechaRecepcionCarta: null,
    });

    expect(resultado).toEqual({ hechos: [], derecho: [] });
  });

  it('no incorpora antecedentes en otras causales', () => {
    const partes = secciones(
      { hechosImputados: 'MARCADOR_QA_EXCLUSIVO' },
      'Ausencia Injustificadas'
    );

    expect(JSON.stringify(partes)).not.toContain(
      'MARCADOR_QA_EXCLUSIVO'
    );
  });

  it('mantiene fundamentos jurídicos condicionales', () => {
    const sinFicha = secciones(null).derecho.join(' ');

    const conFicha = secciones({
      fechaCartaDespido: '2026-11-10',
      descargosTrabajador: 'Versión QA',
    }).derecho.join(' ');

    expect(sinFicha).not.toContain(
      'su registro no acredita por sí solo'
    );

    expect(conFicha).toContain(
      'su registro no acredita por sí solo'
    );

    expect(conFicha).toContain(
      'sin presumir su acreditación'
    );
  });
});
