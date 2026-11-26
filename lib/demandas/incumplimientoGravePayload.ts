import { z } from 'zod';
import { resolveTerminationCase } from '../documents/demanda/resolver/resolveTerminationCase';
import { CASE_KEYS, DISCIPLINARY_KEYS } from '../documents/demanda/types';

/**
 * Antecedentes particulares del art. 160 N.º 7.
 * Ausencia de un campo = sin cambios. null o cadena vacía = limpiar el campo.
 * Ningún campo ausente permite deducir una afirmación sobre los hechos.
 */
const textoOpcional = (max: number) =>
  z.string().max(max)
    .transform((value) => {
      const limpio = value
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(/\r\n?/g, '\n')
        .trim();
      return limpio.length ? limpio : null;
    })
    .nullable()
    .optional();

const DIA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const FECHA_HORA_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function fechaValida(value: string): boolean {
  if (!DIA_ISO.test(value) && !FECHA_HORA_ISO.test(value)) return false;
  const yyyy = Number(value.slice(0, 4));
  const mm = Number(value.slice(5, 7));
  const dd = Number(value.slice(8, 10));
  if (yyyy < 1900 || yyyy > 2200 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
  const dia = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (dia.getUTCFullYear() !== yyyy || dia.getUTCMonth() !== mm - 1 || dia.getUTCDate() !== dd) return false;
  return !Number.isNaN(new Date(DIA_ISO.test(value) ? `${value}T00:00:00.000Z` : value).getTime());
}

const fechaOpcional = z.union([z.string(), z.null()])
  .optional()
  .refine((value) => value == null || fechaValida(value), {
    message: 'La fecha debe tener formato ISO válido (YYYY-MM-DD o fecha/hora con zona).',
  })
  .transform((value) => value == null
    ? value
    : new Date(DIA_ISO.test(value) ? `${value}T00:00:00.000Z` : value));

/** El objeto es parcial para que una edición no sobrescriba campos omitidos. */
export const incumplimientoGravePayloadSchema = z.object({
  fechaCartaDespido: fechaOpcional,
  fechaRecepcionCarta: fechaOpcional,
  medioComunicacion: textoOpcional(160),
  fechaHechoImputado: fechaOpcional,
  hechosImputados: textoOpcional(10000),
  descargosTrabajador: textoOpcional(10000),
  antecedentesRespaldo: textoOpcional(10000),
  observacionesComunicacion: textoOpcional(10000),
}).strict();

export type IncumplimientoGravePayload = z.output<typeof incumplimientoGravePayloadSchema>;

export type SeleccionCausal = {
  motivoTermino?: string | null;
  tipoDespido?: string | null;
  despidoDisciplinario?: string | null;
};

/** Reutiliza el normalizador canónico del motor jurídico, sin duplicar alias. */
export function esCasoIncumplimientoGrave(demanda: SeleccionCausal): boolean {
  const resuelto = resolveTerminationCase(demanda);
  return resuelto.caseKey === CASE_KEYS.DESPIDO_DISCIPLINARIO &&
    resuelto.subKey === DISCIPLINARY_KEYS.INCUMPLIMIENTO_GRAVE;
}

/** No crea una fila si el objeto no contiene valores relevantes. */
export function tieneAntecedentesInformados(data: IncumplimientoGravePayload): boolean {
  return Object.values(data).some((v) => v !== null && v !== undefined);
}
