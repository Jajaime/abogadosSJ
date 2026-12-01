'use client';

import { Calendar } from 'primereact/calendar';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';

export type FichaGraveForm = {
  fechaCartaDespido: string | null;
  fechaRecepcionCarta: string | null;
  medioComunicacion: string | null;
  fechaHechoImputado: string | null;
  hechosImputados: string | null;
  descargosTrabajador: string | null;
  antecedentesRespaldo: string | null;
  observacionesComunicacion: string | null;
};

export const fichaGraveVacia = (): FichaGraveForm => ({
  fechaCartaDespido: null,
  fechaRecepcionCarta: null,
  medioComunicacion: '',
  fechaHechoImputado: null,
  hechosImputados: '',
  descargosTrabajador: '',
  antecedentesRespaldo: '',
  observacionesComunicacion: '',
});

const diaISO = (valor: string | null | undefined) =>
  valor ? valor.slice(0, 10) : null;

export const hidratarFichaGrave = (
  ficha: Partial<FichaGraveForm> | null | undefined
): FichaGraveForm => ({
  fechaCartaDespido: diaISO(ficha?.fechaCartaDespido),
  fechaRecepcionCarta: diaISO(ficha?.fechaRecepcionCarta),
  medioComunicacion: ficha?.medioComunicacion ?? '',
  fechaHechoImputado: diaISO(ficha?.fechaHechoImputado),
  hechosImputados: ficha?.hechosImputados ?? '',
  descargosTrabajador: ficha?.descargosTrabajador ?? '',
  antecedentesRespaldo: ficha?.antecedentesRespaldo ?? '',
  observacionesComunicacion:
    ficha?.observacionesComunicacion ?? '',
});

const fechaParaCalendar = (valor: string | null) =>
  valor ? new Date(`${valor}T12:00:00`) : null;

const fechaDesdeCalendar = (valor: Date | null) => {
  if (!valor) return null;
  const yyyy = valor.getFullYear();
  const mm = String(valor.getMonth() + 1).padStart(2, '0');
  const dd = String(valor.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const camposFecha = [
  { key: 'fechaCartaDespido', label: 'Fecha de la carta de despido' },
  { key: 'fechaRecepcionCarta', label: 'Fecha de recepción de la carta' },
  { key: 'fechaHechoImputado', label: 'Fecha del hecho imputado' },
] as const;

const camposTexto = [
  {
    key: 'hechosImputados',
    label: 'Hechos imputados por el empleador',
    placeholder: 'Relate los hechos según la comunicación de despido.',
  },
  {
    key: 'descargosTrabajador',
    label: 'Descargos o versión del trabajador',
    placeholder: 'Consigne la explicación entregada por el trabajador.',
  },
  {
    key: 'antecedentesRespaldo',
    label: 'Antecedentes de respaldo',
    placeholder: 'Documentos, comunicaciones y otros antecedentes.',
  },
  {
    key: 'observacionesComunicacion',
    label: 'Observaciones sobre la comunicación',
    placeholder: 'Observaciones concretas sobre la carta de despido.',
  },
] as const;

type Props = {
  value: FichaGraveForm;
  onChange: (campo: keyof FichaGraveForm, valor: string | null) => void;
};

export default function IncumplimientoGraveFields({
  value,
  onChange,
}: Props) {
  return (
    <section className="surface-ground border-round p-3 mb-3">
      <h5>ANTECEDENTES PARTICULARES — INCUMPLIMIENTO GRAVE</h5>

      <p className="text-600 mb-4">
        Registre exclusivamente hechos y antecedentes conocidos.
        Los campos son opcionales. La ausencia de información
        no constituye una afirmación sobre lo ocurrido.
      </p>

      <div className="p-fluid formgrid grid">
        {camposFecha.map((campo) => (
          <div className="field col-12 md:col-4" key={campo.key}>
            <label htmlFor={campo.key}>{campo.label}</label>
            <Calendar
              id={campo.key}
              value={fechaParaCalendar(value[campo.key])}
              onChange={(e) =>
                onChange(
                  campo.key,
                  fechaDesdeCalendar(
                    e.value instanceof Date ? e.value : null
                  )
                )
              }
              dateFormat="dd/mm/yy"
              placeholder="dd/mm/aaaa"
              showIcon
              showButtonBar
              locale="es"
            />
          </div>
        ))}

        <div className="field col-12">
          <label htmlFor="medioComunicacion">
            Medio de comunicación del despido
          </label>
          <InputText
            id="medioComunicacion"
            value={value.medioComunicacion ?? ''}
            maxLength={160}
            placeholder="Indique el medio, si se conoce"
            onChange={(e) =>
              onChange('medioComunicacion', e.target.value)
            }
          />
        </div>

        {camposTexto.map((campo) => (
          <div className="field col-12" key={campo.key}>
            <label htmlFor={campo.key}>{campo.label}</label>
            <InputTextarea
              id={campo.key}
              value={value[campo.key] ?? ''}
              onChange={(e) =>
                onChange(campo.key, e.target.value)
              }
              placeholder={campo.placeholder}
              rows={4}
              autoResize
              maxLength={10000}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
