
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('server-only', () => ({}));

import {
  CLIENT_IP_HEADER,
  getLoginClientIp,
  normalizeClientIp,
} from '@/lib/security/client-ip';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Normalizacion de direcciones IP', () => {
  it('conserva una IPv4 valida', () => {
    expect(normalizeClientIp('192.0.2.10'))
      .toBe('192.0.2.10');
  });

  it('elimina espacios externos', () => {
    expect(normalizeClientIp(' 192.0.2.10 '))
      .toBe('192.0.2.10');
  });

  it('normaliza una IPv6 expandida', () => {
    expect(
      normalizeClientIp(
        '2001:0db8:0000:0000:0000:0000:0000:0001'
      )
    ).toBe('2001:db8::1');
  });

  it('normaliza IPv6 con mayusculas', () => {
    expect(normalizeClientIp('2001:DB8::1'))
      .toBe('2001:db8::1');
  });

  it('normaliza IPv4 representada como IPv6', () => {
    expect(normalizeClientIp('::ffff:192.0.2.10'))
      .toBe('192.0.2.10');
  });

  it('normaliza IPv4 mapeada en hexadecimal', () => {
    expect(normalizeClientIp('::ffff:c000:20a'))
      .toBe('192.0.2.10');
  });

  it.each([
    '',
    ' ',
    'localhost',
    '999.0.0.1',
    '192.0.2.10:8080',
    '192.0.2.10, 192.0.2.11',
    'fe80::1%eth0',
    '192.0.2.0/24',
  ])('rechaza IP invalida: %s', (value) => {
    expect(() => normalizeClientIp(value))
      .toThrow('LOGIN_CLIENT_IP_INVALID');
  });
});

describe('Identificacion del cliente en produccion', () => {
  it('utiliza el encabezado exclusivo de Caddy', () => {
    vi.stubEnv('NODE_ENV', 'production');

    const request = new Request(
      'https://example.test/api/login',
      {
        headers: {
          [CLIENT_IP_HEADER]: '192.0.2.10',
        },
      }
    );

    expect(getLoginClientIp(request))
      .toBe('192.0.2.10');
  });

  it('ignora otros encabezados de IP', () => {
    vi.stubEnv('NODE_ENV', 'production');

    const request = new Request(
      'https://example.test/api/login',
      {
        headers: {
          [CLIENT_IP_HEADER]: '192.0.2.10',
          'x-forwarded-for': '192.0.2.20',
          'x-real-ip': '192.0.2.30',
        },
      }
    );

    expect(getLoginClientIp(request))
      .toBe('192.0.2.10');
  });

  it('rechaza ausencia del encabezado confiable', () => {
    vi.stubEnv('NODE_ENV', 'production');

    const request = new Request(
      'https://example.test/api/login',
      {
        headers: {
          'x-forwarded-for': '192.0.2.10',
        },
      }
    );

    expect(() => getLoginClientIp(request))
      .toThrow('LOGIN_CLIENT_IP_MISSING');
  });

  it('rechaza encabezados con multiples IP', () => {
    vi.stubEnv('NODE_ENV', 'production');

    const request = new Request(
      'https://example.test/api/login',
      {
        headers: {
          [CLIENT_IP_HEADER]:
            '192.0.2.10, 192.0.2.20',
        },
      }
    );

    expect(() => getLoginClientIp(request))
      .toThrow('LOGIN_CLIENT_IP_INVALID');
  });
});

describe('Identificacion en desarrollo', () => {
  it('utiliza una IP local controlada', () => {
    vi.stubEnv('NODE_ENV', 'development');

    const request = new Request(
      'http://localhost/api/login',
      {
        headers: {
          [CLIENT_IP_HEADER]: '192.0.2.10',
        },
      }
    );

    expect(getLoginClientIp(request))
      .toBe('127.0.0.1');
  });
});
