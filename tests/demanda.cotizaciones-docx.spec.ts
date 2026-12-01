import { describe, expect, it } from 'vitest';
import {
  construirTextoCotizacionesImpagas,
  buildTemplateData,
} from '../lib/documents/demanda/template/buildTemplateData';

describe('QA-DOCX-5.7.3E2B1: cotizaciones condicionales', () => {
  it('no redacta cotizaciones cuando las tres listas están vacías', () => {
    const texto = construirTextoCotizacionesImpagas({
      cotizacionAfc: [],
      cotizacionSalud: [],
      cotizacionAfp: [],
    });

    expect(texto).toBe('');
  });

  it('muestra solo la categoría que contiene meses impagos', () => {
    const texto = construirTextoCotizacionesImpagas({
      cotizacionAfc: [],
      cotizacionSalud: [],
      cotizacionAfp: ['octubre 2026'],
    });

    expect(texto).toContain('AFP: octubre 2026');
    expect(texto).not.toContain('AFC:');
    expect(texto).not.toContain('Salud:');
  });

  it('admite varias categorías e ignora elementos vacíos', () => {
    const texto = construirTextoCotizacionesImpagas({
      cotizacionAfc: [' ', 'septiembre 2026'],
      cotizacionSalud: ['agosto 2026'],
      cotizacionAfp: [],
    });

    expect(texto).toContain('AFC: septiembre 2026');
    expect(texto).toContain('Salud: agosto 2026');
    expect(texto).toContain(
      'AFC: septiembre 2026; Salud: agosto 2026'
    );
    expect(texto).not.toContain('AFP:');
    expect(texto).toContain('parte demandante');
  });

  it('expone el texto condicional al generador de Word', () => {
    const datos = buildTemplateData({
      ctx: {
        fechaEmision: '',
        demanda: {
          cotizacionAfc: [],
          cotizacionSalud: [],
          cotizacionAfp: ['julio 2026'],
        },
        demandaFmt: {},
        demandadoSolidarios: [],
        demandadoSolidariosFmt: [],
        abogadoPatrocinante: null,
      },
      clauseResult: {
        sections: {
          encabezado: [],
          hechos: [],
          derecho: [],
          peticiones: [],
          otrosi: [],
        },
      },
      hasDemandadoSolidarios: false,
      solidariosInline: '',
    });

    expect(datos.cotizaciones_impagas_texto)
      .toContain('AFP: julio 2026');
  });
});
