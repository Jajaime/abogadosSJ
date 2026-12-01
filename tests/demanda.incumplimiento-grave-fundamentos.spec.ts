import { describe, expect, it } from 'vitest';
import { buildDemandaDocument } from '../lib/documents/demanda/buildDemandaDocument';

const construir = (fecha?: string) => buildDemandaDocument({
  demanda: {
    motivoTermino: 'Despido',
    tipoDespido: 'Disciplinario',
    despidoDisciplinario: 'Incumplimiento Grave',
    ...(fecha ? { fechaTerminoRelaLaboral: fecha } : {}),
  },
  demandaFmt: fecha
    ? { fechaTerminoRelaLaboral_larga: '12 de noviembre de 2026' }
    : {},
});

describe('QA-DOCX-5.7.2B: fundamentos generales de incumplimiento grave', () => {
  it('desarrolla obligación, gravedad y proporcionalidad sin inventar una conclusión', () => {
    const result = construir();
    expect(result.ok).toBe(true);
    const derecho = result.clauseResult?.sections.derecho.join(' ') ?? '';
    expect(derecho).toContain('deberes relevantes');
    expect(derecho).toContain('gravedad suficiente');
    expect(derecho).toContain('examen de proporcionalidad');
    expect(derecho).toContain('la valoración final');
    expect(derecho).not.toContain('mi despido se encuentra del todo injustificado');
  });

  it('considera confianza, consecuencias, reiteración y contexto sin presumir hechos', () => {
    const result = construir('2026-11-12');
    expect(result.ok).toBe(true);
    const derecho = result.clauseResult?.sections.derecho.join(' ') ?? '';
    expect(derecho).toContain('eventual pérdida de confianza');
    expect(derecho).toContain('perjuicio efectivamente producido');
    expect(derecho).toContain('carácter aislado de la conducta');
    expect(derecho).toContain('circunstancias en que habría ocurrido');
    expect(derecho).not.toMatch(/bono trimestral|26 de septiembre de 2025/i);
  });

  it('conserva hechos separados y no afirma recepción ni ausencia de carta', () => {
    const result = construir();
    expect(result.ok).toBe(true);
    const hechos = result.clauseResult?.sections.hechos.join(' ') ?? '';
    const derecho = result.clauseResult?.sections.derecho.join(' ') ?? '';
    expect(hechos).toContain('La parte demandante controvierte');
    expect(hechos).not.toMatch(/Con fecha|comunicó verbalmente|no he recepcionado/i);
    expect(derecho).toContain('artículos 162 y 454');
    expect(derecho).not.toMatch(/me comunicó verbalmente|no he recepcionado/i);
  });
});
