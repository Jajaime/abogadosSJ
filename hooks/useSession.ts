// hooks/useSession.ts
'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/utils/apiClient';

type MeResponse = { roles?: string[]; name?: string | null; email?: string | null } | null;

export function useSession() {
  const [roles, setRoles] = useState<string[]>([]);
  const [name, setName] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        const res = await apiFetch('/api/me', { cache: 'no-store' });
        if (!res.ok) {
          if (alive) {
            setRoles([]);
            setLoading(false);
          }
          return;
        }
        const data: MeResponse = await res.json().catch(() => null);
        if (alive) {
          setRoles(Array.isArray(data?.roles) ? data.roles : []);
          setEmail(typeof data?.email === 'string' ? data.email : null);
          setName(typeof data?.name === 'string' ? data.name.trim() || null : null);
          setLoading(false);
        }
      } catch {
        if (alive) {
          setRoles([]);
          setLoading(false);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  return { roles, name, email, loading, setName };
}
