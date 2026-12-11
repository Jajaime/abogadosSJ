'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button } from 'primereact/button';
import { Password } from 'primereact/password';
import { apiFetch } from '@/utils/apiClient';
import styles from '@/styles/PasswordField.module.scss';

const fields = [
  { key: 'currentPassword', label: 'Contraseña actual', autoComplete: 'current-password', maxLength: 255 },
  { key: 'newPassword', label: 'Nueva contraseña', autoComplete: 'new-password', maxLength: 72 },
  { key: 'confirmation', label: 'Confirmar nueva contraseña', autoComplete: 'new-password', maxLength: 72 },
] as const;

const emptyForm = { currentPassword: '', newPassword: '', confirmation: '' };

export default function PasswordForm() {
  const formId = useId();
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    setError('');
    setSuccess(false);
    if (form.newPassword !== form.confirmation) {
      setError('La confirmación de la contraseña no coincide.');
      return;
    }

    setSaving(true);
    try {
      const response = await apiFetch('/api/me/password', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setError(response.status === 401
          ? 'Tu sesión expiró. Vuelve a iniciar sesión.'
          : data?.error ?? 'No se pudo cambiar la contraseña.');
        return;
      }

      setForm(emptyForm);
      setSuccess(true);
    } catch {
      setError('No se pudo cambiar la contraseña. Inténtalo nuevamente.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="p-fluid" style={{ maxWidth: '32rem' }}>
      <p>Al cambiar tu contraseña, se cerrarán las demás sesiones de tu cuenta.</p>
      {fields.map(({ key, label, autoComplete, maxLength }) => (
        <div className="field" key={key}>
          <label htmlFor={`${formId}-${key}`}>{label}</label>
          <Password
            inputId={`${formId}-${key}`}
            autoComplete={autoComplete}
            value={form[key]}
            onChange={(event) => {
              setForm((previous) => ({ ...previous, [key]: event.target.value }));
              setError('');
              setSuccess(false);
            }}
            maxLength={maxLength}
            required
            disabled={saving}
            feedback={false}
            toggleMask
            className={styles.password}
            inputClassName={styles.input}
            pt={{
              showIcon: { 'aria-label': 'Mostrar contraseña' },
              hideIcon: { 'aria-label': 'Ocultar contraseña' },
            }}
          />
        </div>
      ))}
      <Button type="submit" label="Cambiar contraseña" loading={saving} disabled={saving} />
      {success && <p className="mt-2" role="status">Contraseña actualizada. Tu sesión actual sigue activa.</p>}
      {error && <p className="mt-2" role="alert">{error}</p>}
    </form>
  );
}
