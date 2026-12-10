// hooks/useRut.ts

import { useState } from 'react';
import {
    getRutValidationError,
    isForeignDocument,
    normalizeRut
} from '@/utils/rut';

export type RutMode = 'rut' | 'document';

export interface UseRutOptions {
    mode?: RutMode;
    required?: boolean;
    initial?: string;
}

interface ValidationResult {
    value: string;
    error: string | null;
    hint: string | null;
}

const evaluateDocument = (
    raw: string,
    mode: RutMode,
    required: boolean,
    enforceRequired = false
): ValidationResult => {
    const value = raw.trim();

    if (!value) {
        return {
            value: '',
            error:
                required && enforceRequired
                    ? mode === 'rut'
                        ? 'El RUT es obligatorio.'
                        : 'El documento es obligatorio.'
                    : null,
            hint: null
        };
    }

    if (mode === 'document' && isForeignDocument(value)) {
        return {
            value: raw,
            error: null,
            hint: 'Identificador con formato de documento extranjero.'
        };
    }

    return {
        value: normalizeRut(raw),
        error: getRutValidationError(raw),
        hint: null
    };
};

export const useRut = (
    options: UseRutOptions | string = {}
) => {
    const config =
        typeof options === 'string'
            ? { initial: options }
            : options;

    const {
        mode = 'rut',
        required = true,
        initial = ''
    } = config;

    const [state, setState] = useState<ValidationResult>(
        () => evaluateDocument(initial, mode, required)
    );

    /**
     * Actualiza el valor mientras el usuario escribe.
     */
    const onChange = (raw: string): void => {
        const result = evaluateDocument(
            raw,
            mode,
            required
        );

        setState({
            ...result,
            value: raw
        });
    };

    /**
     * Actualiza el valor al cargar o reiniciar
     * un formulario y recalcula su validación.
     */
    const setValue = (raw: string): void => {
        setState(
            evaluateDocument(raw, mode, required)
        );
    };

    /**
     * Validación explícita antes de guardar.
     */
    const validate = (): boolean => {
        const result = evaluateDocument(
            state.value,
            mode,
            required,
            true
        );

        setState(result);

        return result.error === null;
    };

    /**
     * Reinicia el valor y los mensajes.
     */
    const reset = (): void => {
        setState({
            value: '',
            error: null,
            hint: null
        });
    };

    return {
        value: state.value,
        error: state.error,
        hint: state.hint,
        onChange,
        setValue,
        validate,
        reset
    };
};
