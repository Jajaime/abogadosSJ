import { describe, expect, it } from 'vitest';
import {
  esCasoIncumplimientoGrave,
  incumplimientoGravePayloadSchema,
  tieneAntecedentesInformados,
} from '../lib/demandas/incumplimientoGravePayload';

const causal = {
  motivoTermino: 'Despido',
  tipoDespido: 'Disciplinario',
  despidoDisciplinario: 'Incumplimiento Grave',
};

describe('Antecedentes particulares de incumplimiento grave (contrato Zod)', () => {
  it('identifica exclusivamente la causal mediante el resolver compartido', () => {
    expect(esCasoIncumplimientoGrave(causal)).toBe(true);
    expect(esCasoIncumplimientoGrave({ ...causal, despidoDisciplinario: 'Acoso Sexual' })).toBe(false);
    expect(esCasoIncumplimientoGrave({ ...causal, tipoDespido: 'Necesidades de la Empresa' })).toBe(false);
  });

  it('admite datos parciales sin inventar campos ausentes', () => {
    const parsed = incumplimientoGravePayloadSchema.parse({
      hechosImputados: '  Hecho atribuido según carta.  ',
    });
    expect(parsed.hechosImputados).toBe('Hecho atribuido según carta.');
    expect(parsed.fechaCartaDespido).toBeUndefined();
    expect(parsed.descargosTrabajador).toBeUndefined();
    expect(tieneAntecedentesInformados(parsed)).toBe(true);
  });

  it('admite objeto vacío y distingue ausencia de limpieza explícita', () => {
    const vacio = incumplimientoGravePayloadSchema.parse({});
    expect(tieneAntecedentesInformados(vacio)).toBe(false);
    const limpieza = incumplimientoGravePayloadSchema.parse({ descargosTrabajador: '' });
    expect(limpieza.descargosTrabajador).toBeNull();
    expect(tieneAntecedentesInformados(limpieza)).toBe(false);
  });

  it('acepta fechas ISO válidas en día y timestamp', () => {
    const parsed = incumplimientoGravePayloadSchema.parse({
      fechaCartaDespido: '2026-11-24',
      fechaRecepcionCarta: '2026-11-24T15:30:00.000Z',
    });
    expect(parsed.fechaCartaDespido).toBeInstanceOf(Date);
    expect(parsed.fechaCartaDespido?.toISOString()).toBe('2026-11-24T00:00:00.000Z');
    expect(parsed.fechaRecepcionCarta?.toISOString()).toBe('2026-11-24T15:30:00.000Z');
  });

  it('rechaza fechas imposibles y formatos ambiguos', () => {
    for (const valor of ['2026-02-30', '24/11/2026', '2026-13-01', '2026-11-24T12:00:00']) {
      expect(incumplimientoGravePayloadSchema.safeParse({ fechaHechoImputado: valor }).success).toBe(false);
    }
  });

  it('rechaza propiedades no autorizadas y tipos diferentes de texto', () => {
    expect(incumplimientoGravePayloadSchema.safeParse({ datoExtra: 'x' }).success).toBe(false);
    expect(incumplimientoGravePayloadSchema.safeParse({ hechosImputados: ['x'] }).success).toBe(false);
    expect(incumplimientoGravePayloadSchema.safeParse(null).success).toBe(false);
  });

  it('rechaza textos que exceden los límites sin truncarlos silenciosamente', () => {
    expect(incumplimientoGravePayloadSchema.safeParse({ medioComunicacion: 'x'.repeat(161) }).success).toBe(false);
    expect(incumplimientoGravePayloadSchema.safeParse({ hechosImputados: 'x'.repeat(10001) }).success).toBe(false);
  });

  it('conserva saltos de línea del relato jurídico', () => {
    const parsed = incumplimientoGravePayloadSchema.parse({
      descargosTrabajador: '  Párrafo uno.\r\nPárrafo dos.\n',
    });
    expect(parsed.descargosTrabajador).toBe('Párrafo uno.\nPárrafo dos.');
  });
});
