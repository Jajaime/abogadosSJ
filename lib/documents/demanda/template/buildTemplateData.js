/// lib/documents/demanda/template/buildTemplateData.js

import { sectionsToSingleText, joinParagraphs, cleanParagraphs } from './paragraphUtils';

function buildSolidariosComparecencia(items = []) {
  return items.map((d) => {
    const partes = [
      `${d.nombre_upper ?? ''}, RUT: ${d.rut_fmt ?? ''}`,
    ];
    if (d.domicilio_upper) {
      partes.push(`con domicilio en ${d.domicilio_upper}`);
    }
    if (d.representanteLegal_upper) {
      const rutRep = d.runRepresentanteLegal_fmt
        ? `, RUN: ${d.runRepresentanteLegal_fmt}`
        : '';
      partes.push(`cuya representación legal corresponde a ${d.representanteLegal_upper}${rutRep}`);
    }
    return partes.join(', ');
  }).join('; y ');
}

function mesesImpagosTexto(valor) {
  if (!Array.isArray(valor)) return '';

  return valor
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .join(', ');
}

export function construirTextoCotizacionesImpagas(demanda) {
  const categorias = [
    ['AFC', mesesImpagosTexto(demanda?.cotizacionAfc)],
    ['Salud', mesesImpagosTexto(demanda?.cotizacionSalud)],
    ['AFP', mesesImpagosTexto(demanda?.cotizacionAfp)],
  ].filter(([, meses]) => meses);

  if (categorias.length === 0) return '';

  const detalle = categorias
    .map(([nombre, meses]) => `${nombre}: ${meses}`)
    .join('; ');

  return `Según los antecedentes registrados por la parte demandante, se señalan como impagos los siguientes períodos de cotizaciones previsionales: ${detalle}.`;
}

export function buildTemplateData({
  ctx,
  clauseResult,
  hasDemandadoSolidarios,
  solidariosInline,
}) {
  const sections = clauseResult?.sections ?? {
    encabezado: [],
    hechos: [],
    derecho: [],
    peticiones: [],
    otrosi: [],
  };

  return {
    fechaEmision: ctx.fechaEmision,
    abogado_nombre: ctx.abogadoPatrocinante?.nombreCompleto?.toLocaleUpperCase('es-CL') ?? '',
    abogado_run: ctx.abogadoPatrocinante?.run ?? '',
    abogado_domicilio: ctx.abogadoPatrocinante?.domicilioProfesional?.toLocaleUpperCase('es-CL') ?? '',
    demanda: ctx.demanda,
    demandadoSolidarios: ctx.demandadoSolidarios,
    demandaFmt: ctx.demandaFmt,
    demandadoSolidariosFmt: ctx.demandadoSolidariosFmt,
    solidarios_inline: solidariosInline,
    solidarios_comparecencia: buildSolidariosComparecencia(ctx.demandadoSolidariosFmt),
    hasDemandadoSolidarios,
    hasPeticiones: cleanParagraphs(sections.peticiones ?? []).length > 0,
    cotizaciones_impagas_texto: construirTextoCotizacionesImpagas(ctx.demanda),

    // compatibilidad vieja si aún la ocupas en alguna prueba
    clausulas: sectionsToSingleText(sections),
    clausulasTexto: sectionsToSingleText(sections),

    // NUEVO: cada sección como string listo para Word
    clausulas_encabezado: joinParagraphs(sections.encabezado ?? []),
    clausulas_hechos: joinParagraphs(sections.hechos ?? []),
    clausulas_hechos_parrafos: cleanParagraphs(sections.hechos ?? []),
    clausulas_derecho: joinParagraphs(sections.derecho ?? []),
    clausulas_derecho_parrafos: cleanParagraphs(sections.derecho ?? []),
    clausulas_peticiones: joinParagraphs(sections.peticiones ?? []),
    clausulas_peticiones_parrafos: cleanParagraphs(sections.peticiones ?? []),
    clausulas_otrosi: joinParagraphs(sections.otrosi ?? []),
    clausulas_otrosi_parrafos: cleanParagraphs(sections.otrosi ?? []),

    ...(clauseResult?.flags ?? {}),
  };
}