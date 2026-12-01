import { describe, expect, it } from 'vitest';
import { inflateRawSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  MAX_DOCUMENT_SIZE,
  prepareDemandaDocument,
  renderDemandaDocx,
} from '../lib/documents/demanda/server/generateDemandaDocx';

const marcadores = [
  'MARCADOR_QA_MEDIO',
  'MARCADOR_QA_IMPUTACION',
  'MARCADOR_QA_DESCARGOS',
  'MARCADOR_QA_RESPALDO',
  'MARCADOR_QA_OBSERVACIONES',
];

async function exportarWordQA(
  nombre: string,
  bytes: Uint8Array
) {
  if (process.env.QA_DOCX_EXPORT !== '1') return;

  const carpeta = `${process.cwd()}/qa-docx-preview`;

  await mkdir(carpeta, { recursive: true });
  await writeFile(`${carpeta}/${nombre}`, bytes);
}

const fichaQA = {
  fechaCartaDespido: new Date('2026-11-10T00:00:00.000Z'),
  fechaRecepcionCarta: new Date('2026-11-12T00:00:00.000Z'),
  medioComunicacion: 'MARCADOR_QA_MEDIO: correo ficticio',
  fechaHechoImputado: new Date('2026-11-09T00:00:00.000Z'),
  hechosImputados:
    'MARCADOR_QA_IMPUTACION: conducta atribuida, no acreditada.\nSegundo párrafo ficticio.',
  descargosTrabajador:
    'MARCADOR_QA_DESCARGOS: el trabajador controvierte la imputación.',
  antecedentesRespaldo:
    'MARCADOR_QA_RESPALDO: registro ficticio.',
  observacionesComunicacion:
    'MARCADOR_QA_OBSERVACIONES: revisión pendiente.',
};

function demandaFicticia(ficha: typeof fichaQA | null) {
  return {
    id: -3000000573,
    nombres: 'Persona',
    apPaterno: 'Ficticia',
    apMaterno: 'Prueba',
    run: '11111111-1',
    nacionalidad: 'Chilena',
    estadoCivil: 'Soltera',
    correoElectronico: 'persona-qa@example.invalid',
    domicilioParticular: 'Domicilio ficticio QA',
    fechaNacimiento: new Date('1990-01-01T12:00:00.000Z'),
    fechaInicioRelacionLaboral: new Date('2020-01-01T12:00:00.000Z'),
    fechaTerminoRelaLaboral: new Date('2026-11-12T12:00:00.000Z'),
    naturalezaContrato: 'Indefinido',
    funciones: 'Funciones ficticias QA',
    lugar: 'Lugar ficticio QA',
    jornada: 'Completa',
    remuneracion: 1000000,
    vacaciones: 0,
    formaPago: 'Transferencia',
    cotizacionSalud: [],
    cotizacionAfp: [],
    cotizacionAfc: [],
    prestacionesAdeudadas: [],
    materias: ['Despido Injustificado'],
    nombreRazonSocial: 'Empresa Ficticia QA',
    rutRazonSocial: '76666666-6',
    domicilioRazonSocial: 'Domicilio empresa QA',
    registroAsistencia: false,
    liquidacionSueldo: false,
    anosServicios: false,
    mesAviso: false,
    finiquito: false,
    motivoTermino: 'Despido',
    tipoDespido: 'Disciplinario',
    despidoDisciplinario: 'Incumplimiento Grave',
    demandadoSolidario: [],
    abogadoPatrocinante: {
      id: -1,
      nombreCompleto: 'Abogado Ficticio QA',
      run: '12345678-5',
      domicilioProfesional: 'Domicilio profesional ficticio',
      activo: true,
    },
    incumplimientoGrave: ficha,
  };
}

function preparar(ficha: typeof fichaQA | null) {
  const resultado = prepareDemandaDocument(demandaFicticia(ficha));

  if (!resultado.ok || !('templateData' in resultado)) {
    throw new Error(
      `Preparación Word fallida: ${JSON.stringify(resultado)}`
    );
  }

  return resultado;
}

// Lee word/document.xml usando solamente bibliotecas de Node.
// No descomprime archivos en disco.
function extraerXmlDocumento(bytes: Uint8Array): string {
  const zip = Buffer.from(bytes);
  let final = -1;

  for (
    let i = zip.length - 22;
    i >= Math.max(0, zip.length - 65557);
    i--
  ) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      final = i;
      break;
    }
  }

  if (final < 0) {
    throw new Error('El DOCX no contiene un directorio ZIP válido.');
  }

  const total = zip.readUInt16LE(final + 10);
  let posicion = zip.readUInt32LE(final + 16);

  for (let i = 0; i < total; i++) {
    if (zip.readUInt32LE(posicion) !== 0x02014b50) {
      throw new Error('Directorio ZIP inválido.');
    }

    const metodo = zip.readUInt16LE(posicion + 10);
    const longitud = zip.readUInt32LE(posicion + 20);
    const nombreLen = zip.readUInt16LE(posicion + 28);
    const extraLen = zip.readUInt16LE(posicion + 30);
    const comentarioLen = zip.readUInt16LE(posicion + 32);
    const ubicacion = zip.readUInt32LE(posicion + 42);

    const nombre = zip
      .subarray(posicion + 46, posicion + 46 + nombreLen)
      .toString('utf8');

    if (nombre === 'word/document.xml') {
      if (zip.readUInt32LE(ubicacion) !== 0x04034b50) {
        throw new Error('Entrada ZIP del Word inválida.');
      }

      const inicio =
        ubicacion +
        30 +
        zip.readUInt16LE(ubicacion + 26) +
        zip.readUInt16LE(ubicacion + 28);

      const datos = zip.subarray(inicio, inicio + longitud);

      if (metodo === 0) {
        return datos.toString('utf8');
      }

      if (metodo === 8) {
        return inflateRawSync(datos).toString('utf8');
      }

      throw new Error(`Compresión ZIP no soportada: ${metodo}`);
    }

    posicion += 46 + nombreLen + extraLen + comentarioLen;
  }

  throw new Error('No se encontró word/document.xml.');
}

function textoWord(xml: string): string {
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

describe('QA-DOCX-5.7.3E1: Word integral ficticio', () => {
  it('transfiere los ocho antecedentes al contexto documental', () => {
    const documento = preparar(fichaQA);
    const hechos = documento.templateData.clausulas_hechos;
    const derecho = documento.templateData.clausulas_derecho;

    for (const marcador of marcadores) {
      expect(hechos).toContain(marcador);
    }

    for (const fecha of [
      '10 de noviembre de 2026',
      '12 de noviembre de 2026',
      '9 de noviembre de 2026',
    ]) {
      expect(hechos).toContain(fecha);
    }

    expect(hechos).toContain('Segundo párrafo ficticio.');
    expect(derecho).toContain('obligación contractual concreta');
    expect(derecho).toContain('sin presumir su acreditación');
  });

  it('genera un DOCX real que contiene los antecedentes', async () => {
    const preparado = preparar(fichaQA);
    const bytes = await renderDemandaDocx(preparado.templateData);

    await exportarWordQA(
      'qa_incumplimiento_grave_con_ficha.docx',
      bytes
    );

    expect(bytes.byteLength).toBeGreaterThan(1000);
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_DOCUMENT_SIZE);

    const xml = extraerXmlDocumento(bytes);
    const contenido = textoWord(xml);

    for (const marcador of marcadores) {
      expect(contenido).toContain(marcador);
    }

    expect(contenido).toContain('Segundo párrafo ficticio.');
    expect(contenido).not.toContain('acreditada.Segundo');
    expect(contenido).toContain('obligación contractual concreta');

    expect(contenido).not.toContain('26 de septiembre de 2025');
    expect(contenido).not.toContain('bono trimestral');
  }, 30000);

  it('genera un DOCX sin inventar antecedentes si no hay ficha', async () => {
    const preparado = preparar(null);
    const bytes = await renderDemandaDocx(preparado.templateData);
    await exportarWordQA(
      'qa_incumplimiento_grave_sin_ficha.docx',
      bytes
    );

    const contenido = textoWord(extraerXmlDocumento(bytes));

    expect(contenido).toContain('La parte demandante controvierte');

    for (const marcador of marcadores) {
      expect(contenido).not.toContain(marcador);
    }

    expect(contenido).not.toContain(
      'Fecha informada de la carta de despido'
    );
    expect(contenido).not.toContain('26 de septiembre de 2025');
  }, 30000);

  it('omite cotizaciones vacías y muestra solo los períodos informados', async () => {
    const sinCotizaciones = preparar(null);

    const wordVacio = await renderDemandaDocx(
      sinCotizaciones.templateData
    );

    await exportarWordQA(
      'qa_cotizaciones_vacias.docx',
      wordVacio
    );

    const textoVacio = textoWord(extraerXmlDocumento(wordVacio));

    expect(textoVacio).not.toContain(
      'El término del contrato no se pagaron las leyes sociales'
    );
    expect(textoVacio).not.toContain(
      'se señalan como impagos los siguientes períodos'
    );
    expect(textoVacio).not.toContain('AFC:');
    expect(textoVacio).not.toContain('Salud:');
    expect(textoVacio).not.toContain('AFP:');

    const demandaConAFP = {
      ...demandaFicticia(null),
      cotizacionAfp: ['septiembre 2026'],
    };

    const preparado = prepareDemandaDocument(demandaConAFP);

    if (!preparado.ok || !('templateData' in preparado)) {
      throw new Error('No se pudo preparar el documento con AFP.');
    }

    const wordConAFP = await renderDemandaDocx(
      preparado.templateData
    );

    await exportarWordQA(
      'qa_cotizaciones_solo_afp.docx',
      wordConAFP
    );

    const textoConAFP = textoWord(
      extraerXmlDocumento(wordConAFP)
    );

    expect(textoConAFP).toContain('AFP: septiembre 2026');
    expect(textoConAFP).toContain(
      'cotizaciones previsionales: AFP: septiembre 2026.'
    );
    expect(textoConAFP).toContain(
      'Según los antecedentes registrados por la parte demandante'
    );
    expect(textoConAFP).not.toContain('AFC:');
    expect(textoConAFP).not.toContain('Salud:');
    expect(textoConAFP).not.toContain(
      'El término del contrato no se pagaron las leyes sociales'
    );
  }, 30000);


  it('presenta correctamente la materia seleccionada en el Word', async () => {
    const preparado = preparar(null);

    expect(preparado.templateData.demandaFmt.materias_texto)
      .toBe('DESPIDO INJUSTIFICADO');

    expect(preparado.templateData.demandaFmt.materias_texto_2)
      .toBe('Despido Injustificado');

    const word = await renderDemandaDocx(
      preparado.templateData
    );

    const contenido = textoWord(extraerXmlDocumento(word));

    const textoNormalizado = contenido.replace(/\s+/g, ' ').trim();

    expect(textoNormalizado).toContain('DESPIDO INJUSTIFICADO');
    expect(textoNormalizado).toContain('por Despido Injustificado');
    expect(textoNormalizado).not.toMatch(/\bpor\s*;/);
    expect(textoNormalizado).not.toContain('EN EL PRIMER OTROSI');
    expect(textoNormalizado).toContain('PETICIONES');
  }, 30000);


  it('rechaza la generación Word cuando no hay materias', () => {
    const resultado = prepareDemandaDocument({
      ...demandaFicticia(null),
      materias: [],
    });

    expect(resultado).toMatchObject({
      ok: false,
      code: 'DOCUMENT_BASE_VALIDATION',
      faltantes: ['materias'],
    });
  });

  it('rechaza materias que solo contienen espacios', () => {
    const resultado = prepareDemandaDocument({
      ...demandaFicticia(null),
      materias: [' ', '\t', ''],
    });

    expect(resultado).toMatchObject({
      ok: false,
      code: 'DOCUMENT_BASE_VALIDATION',
      faltantes: ['materias'],
    });
  });


  const materiasInvalidas = [
    ['campo ausente', undefined],
    ['campo nulo', null],
    ['campo como texto', 'Despido Injustificado'],
    ['materia válida y null', ['Despido Injustificado', null]],
    ['materia válida y número', ['Despido Injustificado', 123]],
    ['materia válida y objeto', ['Despido Injustificado', {}]],
    ['materia válida y espacios', ['Despido Injustificado', ' ']],
    ['objeto no convertible', [{ toString: null }]],
  ] as const;

  for (const [nombre, materias] of materiasInvalidas) {
    it(`rechaza materias inválidas: ${nombre}`, () => {
      const resultado = prepareDemandaDocument({
        ...demandaFicticia(null),
        materias,
      });

      expect(resultado).toMatchObject({
        ok: false,
        code: 'DOCUMENT_BASE_VALIDATION',
        faltantes: ['materias'],
      });

      expect(resultado).not.toHaveProperty('templateData');
    });
  }

  it('genera un DOCX con varias materias válidas', async () => {
    const resultado = prepareDemandaDocument({
      ...demandaFicticia(null),
      materias: [
        'Despido Injustificado',
        'Cobro de Prestaciones',
      ],
    });

    if (!resultado.ok || !('templateData' in resultado)) {
      throw new Error('No se aceptaron las materias válidas.');
    }

    expect(resultado.templateData.demandaFmt.materias_texto)
      .toContain('DESPIDO INJUSTIFICADO');

    expect(resultado.templateData.demandaFmt.materias_texto)
      .toContain('COBRO DE PRESTACIONES');

    const word = await renderDemandaDocx(
      resultado.templateData
    );

    const contenido = textoWord(extraerXmlDocumento(word));

    expect(contenido).toContain('DESPIDO INJUSTIFICADO');
    expect(contenido).toContain('COBRO DE PRESTACIONES');
  }, 30000);

  it('omite el título PETICIONES cuando no existen peticiones', async () => {
    const preparado = preparar(null);

    expect(preparado.templateData.hasPeticiones).toBe(true);

    const word = await renderDemandaDocx({
      ...preparado.templateData,
      hasPeticiones: false,
      clausulas_peticiones_parrafos: [],
    });

    const contenido = textoWord(extraerXmlDocumento(word));

    expect(contenido).not.toContain('PETICIONES');
  }, 30000);

});
