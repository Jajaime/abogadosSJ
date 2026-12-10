import { describe, expect, it } from 'vitest';
import { computeDv, getRutValidationError, isForeignDocument, normalizeRut, validateRut } from '../utils/rut';
import { demandaIdentityUpdateSchema, demandaPayloadSchema } from '../types/demanda.schema';

const demanda = () => ({
  nombres: 'Persona', apPaterno: 'Ejemplo', apMaterno: 'QA',
  run: '123456785', fechaNacimiento: '1990-01-10', nacionalidad: 'Chilena',
  correoElectronico: 'qa@example.com', estadoCivil: 'Soltera', domicilioParticular: 'Calle Uno',
  nombreRazonSocial: 'Empresa QA', rutRazonSocial: '76123456-0', domicilioRazonSocial: 'Calle Dos',
  naturalezaContrato: 'Indefinido', funciones: 'Analista', lugar: 'Antofagasta',
  jornada: 'Completa', registroAsistencia: true, formaPago: 'Transferencia',
  liquidacionSueldo: true, fuero: 'No', motivoTermino: 'Renuncia',
});
const solidario = () => ({
  nombreRazonSocial: 'Empresa solidaria QA', rut: '761234560', domicilio: 'Calle Tres',
  representanteLegal: 'Persona QA', runRepresentanteLegal: '6000000-k',
});

describe('Validación y normalización de RUT', () => {
  it.each([['12345678', '5'], ['6000000', 'K'], ['76123456', '0']])('calcula DV de %s', (body, dv) => {
    expect(computeDv(body)).toBe(dv);
  });
  it.each([
    ['123456785', '12.345.678-5'], ['12345678-5', '12.345.678-5'],
    ['12.345.678-5', '12.345.678-5'], [' 6000000-k ', '6.000.000-K'],
    ['761234560', '76.123.456-0'], ['012345674', '1.234.567-4'],
  ])('normaliza %s', (raw, expected) => {
    expect(validateRut(raw)).toBe(true);
    expect(getRutValidationError(raw)).toBeNull();
    expect(normalizeRut(raw)).toBe(expected);
    expect(normalizeRut(expected)).toBe(expected);
  });
  it.each(['', ' ', '12.345.678-9', '45.645.645.645-6', '00.000.000-0', '12--345678-5', 'AB1234567', '12 345678-5', 'K1234567', '12345678-55'])('rechaza RUT %j', (raw) => {
    expect(validateRut(raw)).toBe(false);
    expect(getRutValidationError(raw)).not.toBeNull();
  });
  it('distingue el error de DV del de formato', () => {
    expect(getRutValidationError('12.345.678-9')).toContain('dígito verificador');
    expect(getRutValidationError('45.645.645.645-6')).toContain('longitud');
  });
  it.each(['AB1234567', 'ab-12345'])('conserva documento extranjero %s', (raw) => {
    expect(isForeignDocument(raw)).toBe(true);
    expect(normalizeRut(raw)).toBe(raw);
  });
  it.each(['123456789', '12.345.678-9', '6000000-K', 'A'.repeat(31)])('no clasifica %s como extranjero', (raw) => {
    expect(isForeignDocument(raw)).toBe(false);
  });
});

describe('Documentos en Zod: creación y actualización', () => {
  it('normaliza los cinco campos en creación', () => {
    const result = demandaPayloadSchema.parse({ ...demanda(), runRepresentanteLegal: '6000000-k', demandadoSols: [solidario()] });
    expect(result.run).toBe('12.345.678-5');
    expect(result.rutRazonSocial).toBe('76.123.456-0');
    expect(result.runRepresentanteLegal).toBe('6.000.000-K');
    expect(result.demandadoSols[0]).toMatchObject({ rut: '76.123.456-0', runRepresentanteLegal: '6.000.000-K' });
  });
  it.each(['AB1234567', 'ab-12345'])('acepta documento extranjero del demandante: %s', (run) => {
    expect(demandaPayloadSchema.parse({ ...demanda(), run }).run).toBe(run);
    expect(demandaIdentityUpdateSchema.parse({ run }).run).toBe(run);
  });
  it.each(['run', 'rutRazonSocial', 'runRepresentanteLegal'] as const)('rechaza DV incorrecto en %s', (field) => {
    const change = { [field]: '12.345.678-9' };
    for (const result of [demandaPayloadSchema.safeParse({ ...demanda(), ...change }), demandaIdentityUpdateSchema.safeParse(change)]) {
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues.some(issue => issue.path[0] === field)).toBe(true);
    }
  });
  it.each(['rutRazonSocial', 'runRepresentanteLegal'] as const)('rechaza documento extranjero en %s', (field) => {
    const change = { [field]: 'AB1234567' };
    expect(demandaPayloadSchema.safeParse({ ...demanda(), ...change }).success).toBe(false);
    expect(demandaIdentityUpdateSchema.safeParse(change).success).toBe(false);
  });
  it.each(['rut', 'runRepresentanteLegal'] as const)('valida %s de solidarios', (field) => {
    for (const invalid of ['', 'AB1234567', '12.345.678-9']) {
      const change = { demandadoSols: [{ ...solidario(), [field]: invalid }] };
      for (const result of [demandaPayloadSchema.safeParse({ ...demanda(), ...change }), demandaIdentityUpdateSchema.safeParse(change)]) {
        expect(result.success).toBe(false);
        if (!result.success) expect(result.error.issues.some(issue => issue.path.join('.') === `demandadoSols.0.${field}`)).toBe(true);
      }
    }
  });
  it.each([undefined, null, '', '  '])('permite representante principal opcional: %j', (value) => {
    expect(demandaPayloadSchema.parse({ ...demanda(), runRepresentanteLegal: value }).runRepresentanteLegal).toBeUndefined();
    expect(demandaIdentityUpdateSchema.parse({ runRepresentanteLegal: value }).runRepresentanteLegal).toBeUndefined();
  });
  it.each(['run', 'rutRazonSocial'] as const)('rechaza vacío obligatorio en %s', (field) => {
    expect(demandaPayloadSchema.safeParse({ ...demanda(), [field]: '' }).success).toBe(false);
    expect(demandaIdentityUpdateSchema.safeParse({ [field]: '' }).success).toBe(false);
  });
  it.each([{}, [], 123456785, true, null, 'A'.repeat(31)])('rechaza entrada no admisible como RUN: %j', (run) => {
    expect(demandaPayloadSchema.safeParse({ ...demanda(), run }).success).toBe(false);
    expect(demandaIdentityUpdateSchema.safeParse({ run }).success).toBe(false);
  });
  it('conserva la actualización parcial y normaliza los campos enviados', () => {
    expect(demandaIdentityUpdateSchema.parse({ materias: ['QA'] })).toEqual({});
    expect(demandaIdentityUpdateSchema.parse({ rutRazonSocial: '761234560' })).toEqual({ rutRazonSocial: '76.123.456-0' });
    expect(demandaIdentityUpdateSchema.parse({ demandadoSols: [] })).toEqual({ demandadoSols: [] });
    expect(demandaIdentityUpdateSchema.parse({ demandadoSols: [solidario()] }).demandadoSols?.[0]).toMatchObject({ rut: '76.123.456-0', runRepresentanteLegal: '6.000.000-K' });
  });
  it('rechaza listas de solidarios inválidas o excesivas', () => {
    for (const demandadoSols of [null, {}, Array.from({ length: 21 }, solidario)]) {
      expect(demandaPayloadSchema.safeParse({ ...demanda(), demandadoSols }).success).toBe(false);
      expect(demandaIdentityUpdateSchema.safeParse({ demandadoSols }).success).toBe(false);
    }
  });
});
