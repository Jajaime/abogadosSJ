/// lib/documents/demanda/clauses/despido/disciplinario/incumplimientoGrave.js

import { createClauseResult } from '../../../types';
import { construirContextoIncumplimientoGrave } from './incumplimientoGraveContexto';

export function buildIncumplimientoGrave(ctx, caseInfo) {
  const contexto = construirContextoIncumplimientoGrave(ctx?.incumplimientoGrave);
  const fechaTermino =
    ctx?.demandaFmt?.fechaTerminoRelaLaboral_larga ||
    ctx?.demanda?.fechaTerminoRelaLaboral ||
    '';

  return createClauseResult({
    caseKey: caseInfo.caseKey,
    subKey: caseInfo.subKey,
    flags: {
      ...caseInfo.flags,
      isIncumplimientoGrave: true,
    },
    meta: {
      motivoTermino: caseInfo.normalized?.motivoTermino ?? '',
      tipoDespido: caseInfo.normalized?.tipoDespido ?? '',
      subtipo: caseInfo.normalized?.despidoDisciplinario ?? '',
    },
    sections: {
      encabezado: [
        '3) Motivo Término -> Despido',
        'a) Tipo Despido -> Disciplinario',
        '1) Disciplinario -> Incumplimiento Grave',
        'Incumplimiento Grave',
      ],
      hechos: [
        ...contexto.hechos,
        ...(fechaTermino ? [`Con fecha ${fechaTermino}, terminó la relación laboral.`] : []),
        'La parte demandante controvierte la aplicación de la causal disciplinaria de incumplimiento grave de las obligaciones que impone el contrato.',
      ],
      derecho: [
        ...contexto.derecho,
        '7. Incumplimiento grave de las obligaciones que impone el contrato.',
        'El incumplimiento grave de las obligaciones que impone el contrato es la causal genérica del despido disciplinario e implica un incumplimiento de tal entidad que el empleador puede poner fin al contrato. Como tal, sus requisitos identificados por la doctrina son los siguientes:',
        'Para examinar la causal del artículo 160 N.º 7 debe identificarse la obligación contractual cuyo incumplimiento se atribuye al trabajador, su relación con las funciones y el alcance de la conducta imputada. El análisis no se agota en citar de manera genérica el contrato o el reglamento interno: requiere examinar los deberes relevantes y los hechos concretos que se hayan comunicado y acreditado.',
        'No todo incumplimiento contractual justifica, por sí solo, la decisión de terminar la relación laboral. La gravedad debe apreciarse atendiendo a la naturaleza de la obligación, el contexto de los hechos y su incidencia en la continuidad del vínculo, según los antecedentes disponibles en cada causa.',
        'En la ponderación pueden considerarse las medidas disciplinarias legalmente disponibles y el contenido de las obligaciones invocadas. La existencia de otras medidas no permite concluir automáticamente que todo despido sea injustificado; su pertinencia depende de la entidad de los hechos del caso.',
        'El incumplimiento debe revestir gravedad suficiente para justificar el término del contrato. La calificación contractual o reglamentaria de una conducta como grave no releva de examinar su entidad real y sus circunstancias; la valoración final de la causal controvertida corresponde al tribunal.',
        'Entre los elementos relevantes para ese examen pueden encontrarse las funciones desempeñadas, el deber presuntamente infringido, las consecuencias de la conducta, la trayectoria laboral y la reacción de las partes. Ninguno de estos elementos se presume acreditado por el solo hecho de invocarse la causal.',
        'La eventual pérdida de confianza ha de examinarse a partir de hechos objetivos vinculados con las obligaciones laborales y no únicamente desde una apreciación subjetiva. Si el empleador invoca una afectación a la confianza, corresponderá contrastarla con la conducta descrita y con los antecedentes efectivamente acreditados.',
        'La naturaleza de las funciones puede influir en esa evaluación, pero no basta por sí sola para presumir una ruptura de confianza ni para descartar la procedencia de la causal.',
        'La evaluación de las consecuencias de la conducta puede comprender un perjuicio efectivamente producido o un riesgo relevante asociado a los deberes laborales, si ello se desprende de los hechos comunicados y de la prueba. No corresponde afirmar de manera automática que hubo daño, que no lo hubo o que existió peligro.',
        'Para valorar esta circunstancia debe identificarse, cuando resulte pertinente, qué interés o actividad fue afectada o expuesta a riesgo y qué relación existe entre esa consecuencia y la obligación supuestamente incumplida.',
        'La reiteración o el carácter aislado de la conducta imputada son circunstancias que pueden incidir en la apreciación de su gravedad. Para ponderarlas debe atenderse a los hechos atribuidos, su frecuencia y la información verificable acerca del desempeño anterior del trabajador.',
        'La existencia de un único episodio no excluye necesariamente la gravedad, así como la referencia genérica a varias conductas no acredita, por sí misma, que éstas hayan ocurrido; cada afirmación requiere sustento particular.',
        'Es necesario confrontar la conducta atribuida con las circunstancias en que habría ocurrido, las instrucciones efectivamente impartidas, las condiciones de prestación de los servicios y los antecedentes que pudieran explicarla o justificarla. Esos elementos deben incorporarse únicamente cuando consten en la causa.',
        'La procedencia de cualquier explicación o descargo ha de apreciarse a partir de antecedentes concretos, sin inferir que se formularon descargos o solicitudes por el mero hecho de impugnarse el despido.',
        'El examen de proporcionalidad exige relacionar la entidad de la conducta imputada con la severidad del despido disciplinario y sus efectos, considerando las circunstancias del caso. La existencia de mecanismos de corrección o sanciones menos intensas puede ser un antecedente de análisis, sin establecer por sí sola la procedencia o improcedencia del despido.',
        'Cuando se controvierta la gravedad, corresponde explicar sobre qué hechos y antecedentes se sostiene esa impugnación. La falta de proporcionalidad no puede tenerse por establecida sin relacionar la medida adoptada con las circunstancias probadas.',
        'La impugnación del despido fundado en el artículo 160 N.º 7 requiere confrontar las obligaciones laborales concretas, los hechos invocados en la comunicación de término y la gravedad que se les atribuye. La aplicación de la causal debe examinarse según las circunstancias que consten en esta causa, sin atribuir a las partes hechos no acreditados.',
        'Según los artículos 162 y 454 del Código del Trabajo, debe atenderse a la comunicación de despido y a los hechos que en ella se expresan, sin presumir que la carta fue enviada, recibida u omitida cuando esa información no esté disponible. La regularidad y suficiencia de la comunicación deberán examinarse atendiendo a los antecedentes que efectivamente consten en el proceso.',
        'Conforme mandata el Artículo 454, número uno inciso segundo, " ... , en los juicios sobre despido corresponderá en primer lugar al demandado la rendición de la prueba, debiendo acreditar la veracidad de los hechos imputados en las comunicaciones a que se refieren los incisos primero y cuarto del artículo 162, sin que pueda alegar en el juicio hechos distintos como justificativos del despido".',
        'En virtud del principio de estabilidad laboral, y entendiendo que el término de un vínculo laboral debe ser excepcional y por cumplirse con las causales previamente establecidas por el legislador, se ha consensuado tanto en la jurisprudencia como la doctrina el hecho de que toda carta de aviso de término de un vínculo laboral debe venir acompañado de los hechos y circunstancias que lo fundan.',
        'El Artículo 168 del Código del Trabajo contempla la impugnación judicial del despido cuando se estima injustificada, indebida o improcedente la causal invocada, y regula las indemnizaciones e incrementos que pueden corresponder según lo que se determine en juicio.',
      ],
      peticiones: [
        `En consecuencia, procede otorgar la indemnización sustitutiva del aviso previo, que asciende en concreto a la suma de ${ctx?.demandaFmt?.remuneracion_clp ?? '____________________'}.`,
        `También, por tanto, procede otorgar indemnización por años de servicio, correspondiente a: ${ctx?.demandaFmt?.indemnizacion_monto_clp ?? '____________________'} y es procedente que esta sea incrementada en un 80% siendo esta suma según apreciación de S.S. a si el despido es declarado con aplicación indebida de las causales del Artículo 160 del CT.`,
      ],
      otrosi: [],
    },
  });
}