// QA-DOCX-5.7.3D2
// Redacta antecedentes sin convertir alegaciones en hechos probados.

const texto = (valor) =>
  typeof valor === 'string'
    ? valor.replace(/\r\n?/g, '\n').trim()
    : '';

const fechaLarga = (valor) => {
  if (valor instanceof Date && Number.isNaN(valor.getTime())) {
    return '';
  }

  const entrada = valor instanceof Date
    ? valor.toISOString()
    : typeof valor === 'string' ? valor : '';

  if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(entrada)) {
    return '';
  }

  const dia = entrada.slice(0, 10);
  const fecha = new Date(`${dia}T12:00:00.000Z`);

  if (
    Number.isNaN(fecha.getTime()) ||
    fecha.toISOString().slice(0, 10) !== dia
  ) {
    return '';
  }

  return new Intl.DateTimeFormat('es-CL', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(fecha);
};

export function construirContextoIncumplimientoGrave(ficha) {
  const hechos = [];
  const derecho = [];

  if (!ficha || typeof ficha !== 'object' || Array.isArray(ficha)) {
    return { hechos, derecho };
  }

  const agregarFecha = (nombre, valor) => {
    const fecha = fechaLarga(valor);

    if (fecha) {
      hechos.push(`${nombre}: ${fecha}.`);
    }

    return Boolean(fecha);
  };

  const agregarTexto = (nombre, valor) => {
    const contenido = texto(valor);

    if (contenido) {
      const fragmentos = contenido
        .split(/\n+/)
        .map((linea) => linea.trim())
        .filter(Boolean);

      fragmentos.forEach((fragmento, indice) => {
        const cierre = /[.!?…]$/.test(fragmento) ? '' : '.';
        const prefijo = indice === 0 ? `${nombre}: ` : '';
        hechos.push(`${prefijo}«${fragmento}»${cierre}`);
      });
    }

    return Boolean(contenido);
  };

  const carta = agregarFecha(
    'Fecha informada de la carta de despido',
    ficha.fechaCartaDespido
  );

  const recepcion = agregarFecha(
    'Fecha de recepción informada por el trabajador',
    ficha.fechaRecepcionCarta
  );

  const medio = agregarTexto(
    'Medio de comunicación informado',
    ficha.medioComunicacion
  );

  agregarFecha(
    'Fecha señalada para el hecho imputado',
    ficha.fechaHechoImputado
  );

  const imputacion = agregarTexto(
    'Hechos atribuidos al trabajador por el empleador, según los antecedentes registrados',
    ficha.hechosImputados
  );

  const descargos = agregarTexto(
    'Versión o descargos atribuidos al trabajador',
    ficha.descargosTrabajador
  );

  agregarTexto(
    'Antecedentes señalados como respaldo, sujetos a valoración probatoria',
    ficha.antecedentesRespaldo
  );

  agregarTexto(
    'Observaciones registradas sobre la comunicación',
    ficha.observacionesComunicacion
  );

  if (carta || recepcion || medio) {
    derecho.push(
      'Las fechas y el medio de comunicación consignados deben contrastarse con la documentación disponible y las formalidades aplicables; su registro no acredita por sí solo el envío, la recepción ni la suficiencia de la carta de despido.'
    );
  }

  if (imputacion) {
    derecho.push(
      'La imputación atribuida al empleador debe relacionarse con una obligación contractual concreta y examinarse a la luz de la prueba; su sola descripción no demuestra que la conducta ocurrió ni que reviste gravedad suficiente.'
    );
  }

  if (descargos) {
    derecho.push(
      'La versión o los descargos atribuidos al trabajador deben valorarse junto con los demás antecedentes de la causa, sin presumir su acreditación por el solo hecho de haber sido registrados.'
    );
  }

  return { hechos, derecho };
}
