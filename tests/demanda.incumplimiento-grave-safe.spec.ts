import { describe, expect, it } from 'vitest';
import { buildDemandaDocument } from '../lib/documents/demanda/buildDemandaDocument';
import { CASE_KEYS, DISCIPLINARY_KEYS } from '../lib/documents/demanda/types';

const makeCase = (fecha?: string) => buildDemandaDocument({
  demanda: {
    motivoTermino: 'Despido',
    tipoDespido: 'Disciplinario',
    despidoDisciplinario: 'Incumplimiento Grave',
    ...(fecha ? { fechaTerminoRelaLaboral: fecha } : {}),
  },
  demandaFmt: fecha ? { fechaTerminoRelaLaboral_larga: '12 de noviembre de 2026' } : {},
});

const texto = (sections: Record<string, string[]>) =>
  Object.values(sections).flat().join(' ');

describe('QA-DOCX-5.7.2: incumplimiento grave sin hechos inventados', () => {
  it('utiliza solo la fecha del caso y conserva el fundamento general', () => {
    const result = makeCase('2026-11-12');
    expect(result.ok).toBe(true);
    expect(result.caseInfo?.caseKey).toBe(CASE_KEYS.DESPIDO_DISCIPLINARIO);
    expect(result.caseInfo?.subKey).toBe(DISCIPLINARY_KEYS.INCUMPLIMIENTO_GRAVE);
    const sections = result.clauseResult?.sections as Record<string, string[]>;
    expect(sections.hechos.join(' ')).toContain('12 de noviembre de 2026');
    expect(sections.derecho.join(' ')).toContain('Artículo 168 del Código del Trabajo');
    expect(sections.derecho.join(' ')).toContain('Artículo 454');
    const doc = texto(sections);
    expect(doc).not.toMatch(/26 de septiembre de 2025|bono trimestral/i);
    expect(doc).not.toMatch(/me comunicó verbalmente|no he recepcionado/i);
    expect(doc).not.toMatch(/sin una investigación previa particular/i);
  });

  it('no inventa la fecha ni una carta de despido cuando no constan', () => {
    const result = makeCase();
    expect(result.ok).toBe(true);
    const sections = result.clauseResult?.sections as Record<string, string[]>;
    const hechosYDerecho = [...sections.hechos, ...sections.derecho].join(' ');
    expect(hechosYDerecho).not.toMatch(/2025|____|me comunicó verbalmente|no he recepcionado/i);
    expect(sections.hechos.join(' ')).toContain('La parte demandante controvierte');
    expect(sections.hechos.join(' ')).not.toContain('Con fecha');
  });
});
