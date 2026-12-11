'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button } from 'primereact/button';
import { InputText } from 'primereact/inputtext';
import { useAccountSession } from '@/layout/context/sessioncontext';
import { apiFetch } from '@/utils/apiClient';

const roleLabels: Record<string, string> = {
  admin: 'Administrador',
  redactor: 'Redactor',
  user: 'Usuario',
};

export default function ProfileForm() {
  const formId = useId();
  const { name, email, roles, loading, setName } = useAccountSession();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const value = draft ?? name ?? '';
  const canSave = value.trim().length > 0 && value.trim() !== (name ?? '') && !saving;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;

    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const response = await apiFetch('/api/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: value }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(response.status === 401 ? 'Tu sesión expiró. Vuelve a iniciar sesión.' : result.error ?? 'No se pudo guardar el nombre.');
        return;
      }
      setName(result.name);
      setDraft(null);
      setSuccess('Nombre actualizado.');
    } catch {
      setError('No se pudo guardar el nombre. Inténtalo nuevamente.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p role="status">Cargando perfil…</p>;
  if (!email) return <p role="alert">No se pudo cargar el perfil. Vuelve a cargar la página.</p>;

  return (
    <form onSubmit={save} className="p-fluid mb-4" style={{ maxWidth: '32rem' }}>
      <div className="field">
        <label htmlFor={`${formId}-nombre`}>Nombre visible</label>
        <InputText
          id={`${formId}-nombre`}
          autoComplete="name"
          value={value}
          onChange={(event) => {
            setDraft(event.target.value);
            setError('');
            setSuccess('');
          }}
          required
          maxLength={120}
          disabled={saving}
        />
      </div>
      <div className="field">
        <label htmlFor={`${formId}-correo`}>Correo de acceso</label>
        <InputText id={`${formId}-correo`} value={email} readOnly />
      </div>
      <div className="field">
        <label htmlFor={`${formId}-roles`}>Rol</label>
        <InputText id={`${formId}-roles`} value={roles.map((role) => roleLabels[role] ?? role).join(', ') || 'Sin rol asignado'} readOnly />
      </div>
      <Button type="submit" label="Guardar nombre" loading={saving} disabled={!canSave} />
      {success && <p className="mt-2" role="status">{success}</p>}
      {error && <p className="mt-2" role="alert">{error}</p>}
    </form>
  );
}
