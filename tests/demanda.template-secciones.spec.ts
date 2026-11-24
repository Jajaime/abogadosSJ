import { describe, expect, it } from 'vitest';

import { buildTemplateData } from '../lib/documents/demanda/template/buildTemplateData';

const ctx = {
  fechaEmision: '24 de noviembre de 2026',
  demanda: {},
  demandaFmt: {},
  demandadoSolidarios: [],
  demandadoSolidariosFmt: [],
  abogadoPatrocinante: null,
};

const build = (sections: Record<string, string[]>) => buildTemplateData({
  ctx,
  clauseResult: { sections },
  hasDemandadoSolidarios: false,
  solidariosInline: '',
});

describe('QA-DOCX-5.7.1 - secciones independientes', () => {
  it('mantiene hechos, derecho y peticiones como párrafos separados', () => {
    const data = build({
      hechos: ['  Primer hecho  ', 'Segundo   hecho'],
      derecho: ['Fundamento 1', 'Fundamento 2'],
      peticiones: ['Petición 1'],
      otrosi: [],
    });
    expect(data.clausulas_hechos_parrafos).toEqual(['Primer hecho', 'Segundo hecho']);
    expect(data.clausulas_derecho_parrafos).toEqual(['Fundamento 1', 'Fundamento 2']);
    expect(data.clausulas_peticiones_parrafos).toEqual(['Petición 1']);
    expect(data.clausulas_otrosi_parrafos).toEqual([]);
  });

  it('conserva los campos de compatibilidad y expone otrosíes por párrafo', () => {
    const data = build({
      encabezado: ['Título interno'],
      hechos: ['Hecho A'],
      derecho: ['Derecho B'],
      peticiones: ['Petición C'],
      otrosi: ['PRIMER OTROSÍ: Documentos', 'SEGUNDO OTROSÍ: Notificaciones'],
    });
    expect(data.clausulas_otrosi_parrafos).toEqual([
      'PRIMER OTROSÍ: Documentos',
      'SEGUNDO OTROSÍ: Notificaciones',
    ]);
    expect(data.clausulas_hechos).toBe('Hecho A');
    expect(data.clausulas_otrosi).toContain('SEGUNDO OTROSÍ');
    expect(data.clausulasTexto).toContain('Título interno');
  });
});
