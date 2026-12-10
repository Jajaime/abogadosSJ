// utils/rut.ts

/**
 * Elimina únicamente los separadores de un RUT.
 * No elimina letras ni caracteres inválidos silenciosamente.
 */
export const cleanRut = (input: string): string =>
    input.trim().toUpperCase().replace(/[.-]/g, '');

/**
 * Formatea un RUT limpio incorporando puntos y guión.
 */
export const formatRut = (clean: string): string => {
    if (clean.length < 2) return clean;

    if (!/^[0-9]+[0-9K]$/.test(clean)) {
        return clean;
    }

    const body = clean.slice(0, -1);
    const dv = clean.slice(-1);

    const withDots = body.replace(
        /\B(?=(\d{3})+(?!\d))/g,
        '.'
    );

    return `${withDots}-${dv}`;
};

/**
 * Calcula el dígito verificador mediante módulo 11.
 */
export const computeDv = (body: string): string => {
    if (!/^[0-9]+$/.test(body)) {
        return '';
    }

    let sum = 0;
    let mul = 2;

    for (let i = body.length - 1; i >= 0; i--) {
        sum += Number(body[i]) * mul;
        mul = mul === 7 ? 2 : mul + 1;
    }

    const result = 11 - (sum % 11);

    if (result === 11) return '0';
    if (result === 10) return 'K';

    return String(result);
};

/**
 * Comprueba los formatos admitidos:
 * 123456785
 * 12345678-5
 * 12.345.678-5
 */
const hasValidRutFormat = (input: string): boolean => {
    const value = input.trim().toUpperCase();

    return (
        /^[0-9]+[0-9K]$/.test(value) ||
        /^[0-9]+-[0-9K]$/.test(value) ||
        /^[0-9]{1,3}(?:\.[0-9]{3})+-[0-9K]$/.test(value)
    );
};

/**
 * Comprueba si el valor tiene estructura de RUT.
 * No verifica todavía el dígito verificador.
 */
export const looksLikeRut = (input: string): boolean => {
    if (!hasValidRutFormat(input)) return false;

    const clean = cleanRut(input);

    if (!/^[0-9]{1,8}[0-9K]$/.test(clean)) {
        return false;
    }

    const body = clean.slice(0, -1);

    return Number(body) > 0;
};

/**
 * Devuelve el motivo de invalidación del RUT.
 * Retorna null cuando el RUT es válido.
 */
export const getRutValidationError = (
    input: string
): string | null => {
    if (!input.trim()) {
        return 'El RUT es obligatorio.';
    }

    if (!/^[0-9Kk.-]+$/.test(input.trim())) {
        return 'RUT inválido. Contiene caracteres no permitidos.';
    }

    if (!looksLikeRut(input)) {
        return 'RUT inválido. Revisa la longitud y el formato.';
    }

    const clean = cleanRut(input);
    const body = clean.slice(0, -1);
    const dv = clean.slice(-1);

    if (computeDv(body) !== dv) {
        return 'RUT inválido. Revisa el dígito verificador.';
    }

    return null;
};

/**
 * Valida completamente un RUT chileno.
 */
export const validateRut = (input: string): boolean =>
    getRutValidationError(input) === null;

/** Regla provisional compartida para identificadores extranjeros. */
export const isForeignDocument = (input: string): boolean => {
    const value = input.trim();
    return /^[A-Za-z0-9][A-Za-z0-9-]{2,29}$/.test(value) &&
        /[A-JL-Za-jl-z]/.test(value);
};

/**
 * Normaliza un RUT cuando tiene una estructura reconocible.
 * Conserva entradas inválidas o documentos extranjeros
 * para evitar alterar información ingresada por el usuario.
 */
export const normalizeRut = (input: string): string => {
    if (!looksLikeRut(input)) {
        return input;
    }

    const clean = cleanRut(input);
    const body = clean.slice(0, -1).replace(/^0+/, '');
    const dv = clean.slice(-1);

    return formatRut(`${body}${dv}`);
};
