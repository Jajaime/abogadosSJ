
import 'server-only';

import { isIP } from 'node:net';

export const CLIENT_IP_HEADER = 'x-sj-client-ip';

/**
 * Normaliza IPv4 e IPv6 para impedir que distintas
 * representaciones de una IP generen claves diferentes.
 */
export function normalizeClientIp(value: string): string {
  const ip = value.trim();

  if (!ip || ip.includes('%')) {
    throw new Error('LOGIN_CLIENT_IP_INVALID');
  }

  const version = isIP(ip);

  if (version === 4) {
    return ip;
  }

  if (version === 6) {
    const canonical = new URL(`http://[${ip}]/`)
      .hostname
      .slice(1, -1);

    // IPv4 representada como IPv6.
    const mapped = canonical.match(
      /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/
    );

    if (mapped) {
      const high = parseInt(mapped[1], 16);
      const low = parseInt(mapped[2], 16);

      return [
        high >> 8,
        high & 255,
        low >> 8,
        low & 255,
      ].join('.');
    }

    return canonical;
  }

  throw new Error('LOGIN_CLIENT_IP_INVALID');
}

/**
 * Produccion: requiere el encabezado establecido por Caddy.
 * Desarrollo y pruebas: utiliza un contador local compartido.
 */
export function getLoginClientIp(request: Request): string {
  if (process.env.NODE_ENV !== 'production') {
    return '127.0.0.1';
  }

  const value = request.headers.get(CLIENT_IP_HEADER);

  if (!value) {
    throw new Error('LOGIN_CLIENT_IP_MISSING');
  }

  return normalizeClientIp(value);
}
