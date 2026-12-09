import { readFileSync } from 'node:fs';


import {
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto';

import { PrismaClient } from '@prisma/client';

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('server-only', () => ({}));

const enabled =
  process.env.RUN_POSTGRES_INTEGRATION === '1';

const integration = enabled
  ? describe
  : describe.skip;

integration('Rate limiting con PostgreSQL real', () => {
  let db: PrismaClient;

  let limiter:
    typeof import('../lib/security/login-rate-limit');

  let shared:
    typeof import('../lib/prisma') | undefined;

  let verified = false;

  const secret = randomBytes(32).toString('hex');

  const keys = new Set<string>();

  function trackKey(
    scope: 'account' | 'ip',
    identifier: string
  ): string {
    const key = createHmac(
      'sha256',
      Buffer.from(secret, 'hex')
    )
      .update(`${scope}:${identifier}`, 'utf8')
      .digest('hex');

    keys.add(key);

    return key;
  }

  function newAccount() {
    const email =
      `it-limit-${randomUUID()}@example.test`;

    return {
      email,
      key: trackKey('account', email),
    };
  }

  function newIp() {
    const bytes = randomBytes(8);

    const groups = Array.from(
      { length: 4 },
      (_, i) => bytes.readUInt16BE(i * 2).toString(16)
    );

    const ip =
      `2001:db8:${groups.join(':')}:1:1`;

    return {
      ip,
      key: trackKey('ip', ip),
    };
  }

  beforeAll(async () => {
    const raw = process.env.DATABASE_URL;

    if (!raw) {
      throw new Error('DATABASE_URL ausente');
    }

    const url = new URL(raw);

    const safe =
      url.protocol === 'postgresql:' &&
      url.hostname === '127.0.0.1' &&
      url.port === '5434' &&
      url.username === 'abogadossj_it' &&
      url.pathname === '/abogadossj_it';

    if (!safe) {
      throw new Error(
        'SEGURIDAD: destino PostgreSQL no autorizado'
      );
    }

    db = new PrismaClient();

    await db.$connect();

    const identity = await db.$queryRaw<
      Array<{ db: string; usuario: string }>
    >`
      SELECT
        current_database() AS db,
        current_user AS usuario
    `;

    if (
      identity[0]?.db !== 'abogadossj_it' ||
      identity[0]?.usuario !== 'abogadossj_it'
    ) {
      throw new Error(
        'SEGURIDAD: identidad PostgreSQL incorrecta'
      );
    }

    verified = true;

    vi.stubEnv('LOGIN_RATE_LIMIT_SECRET', secret);

    shared = await import('../lib/prisma');

    limiter = await import(
      '../lib/security/login-rate-limit'
    );
  }, 30000);

  afterEach(async () => {
    if (!verified || keys.size === 0) {
      return;
    }

    // Elimina exclusivamente los registros
    // generados por esta suite.
    await db.loginRateLimit.deleteMany({
      where: {
        key: { in: [...keys] },
      },
    });

    keys.clear();
  });

  afterAll(async () => {
    try {
      await shared?.prisma.$disconnect();
      await db?.$disconnect();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('IT01: admite cinco intentos por cuenta', async () => {
    const { email, key } = newAccount();

    for (let i = 0; i < 5; i++) {
      const result =
        await limiter.consumeLoginAccount(email);

      expect(result.allowed).toBe(true);
    }

    const blocked =
      await limiter.consumeLoginAccount(email);

    expect(blocked).toMatchObject({
      allowed: false,
    });

    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds)
        .toBeGreaterThan(0);

      expect(blocked.retryAfterSeconds)
        .toBeLessThanOrEqual(900);
    }

    const record =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(record.attempts).toBe(5);
  });

  it('IT02: admite veinte intentos por IP', async () => {
    const { ip, key } = newIp();

    for (let i = 0; i < 20; i++) {
      const result =
        await limiter.consumeLoginIp(ip);

      expect(result.allowed).toBe(true);
    }

    const blocked =
      await limiter.consumeLoginIp(ip);

    expect(blocked.allowed).toBe(false);

    const record =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(record.attempts).toBe(20);
  });

  it('IT03: controla concurrencia por cuenta', async () => {
    const { email, key } = newAccount();

    const results = await Promise.all(
      Array.from(
        { length: 12 },
        () => limiter.consumeLoginAccount(email)
      )
    );

    expect(
      results.filter(r => r.allowed)
    ).toHaveLength(5);

    expect(
      results.filter(r => !r.allowed)
    ).toHaveLength(7);

    const record =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(record.attempts).toBe(5);
  }, 30000);

  it('IT04: controla concurrencia por IP', async () => {
    const { ip, key } = newIp();

    const results = await Promise.all(
      Array.from(
        { length: 25 },
        () => limiter.consumeLoginIp(ip)
      )
    );

    expect(
      results.filter(r => r.allowed)
    ).toHaveLength(20);

    expect(
      results.filter(r => !r.allowed)
    ).toHaveLength(5);

    const record =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(record.attempts).toBe(20);
  }, 30000);

  it('IT05: reinicia una ventana expirada', async () => {
    const { email, key } = newAccount();

    for (let i = 0; i < 5; i++) {
      await limiter.consumeLoginAccount(email);
    }

    // Simula expiracion utilizando el reloj PostgreSQL.
    // No es necesario esperar quince minutos.
    await db.$executeRaw`
      UPDATE "LoginRateLimit"
      SET "expiresAt" =
        statement_timestamp() - INTERVAL '1 second'
      WHERE "key" = ${key}
    `;

    const result =
      await limiter.consumeLoginAccount(email);

    expect(result.allowed).toBe(true);

    const record =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(record.attempts).toBe(1);
  });

  it('IT06: no prolonga una ventana bloqueada', async () => {
    const { email, key } = newAccount();

    for (let i = 0; i < 5; i++) {
      await limiter.consumeLoginAccount(email);
    }

    const before =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    for (let i = 0; i < 3; i++) {
      const result =
        await limiter.consumeLoginAccount(email);

      expect(result.allowed).toBe(false);
    }

    const after =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(after.attempts).toBe(5);

    expect(after.expiresAt.getTime())
      .toBe(before.expiresAt.getTime());
  });

  it('IT07: mantiene cuentas independientes', async () => {
    const first = newAccount();
    const second = newAccount();

    for (let i = 0; i < 5; i++) {
      await limiter.consumeLoginAccount(first.email);
    }

    expect(
      await limiter.consumeLoginAccount(first.email)
    ).toMatchObject({ allowed: false });

    expect(
      await limiter.consumeLoginAccount(second.email)
    ).toEqual({ allowed: true });
  });

  it('IT08: normaliza el correo de una cuenta', async () => {
    const { email, key } = newAccount();

    await limiter.consumeLoginAccount(email);

    await limiter.consumeLoginAccount(
      email.toUpperCase()
    );

    await limiter.consumeLoginAccount(
      ` ${email} `
    );

    const record =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(record.attempts).toBe(3);
  });

  it('IT09: almacena identificadores HMAC', async () => {
    const { email, key } = newAccount();

    await limiter.consumeLoginAccount(email);

    // Lectura mediante un cliente Prisma independiente
    // del utilizado por el servicio.
    const record =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key },
      });

    expect(record.key).toMatch(/^[a-f0-9]{64}$/);
    expect(record.key).not.toContain(email);
    expect(record.attempts).toBe(1);
  });


  it('IT11: elimina registros antiguos y conserva los vigentes', async () => {
    const old = newAccount();
    const recent = newAccount();
    const active = newAccount();

    await db.$executeRaw`
      INSERT INTO "LoginRateLimit"
        ("key", "attempts", "expiresAt")
      VALUES
        (
          ${old.key},
          5,
          statement_timestamp() - INTERVAL '25 hours'
        ),
        (
          ${recent.key},
          5,
          statement_timestamp() - INTERVAL '1 hour'
        ),
        (
          ${active.key},
          3,
          statement_timestamp() + INTERVAL '10 minutes'
        )
    `;

    const sql = readFileSync(
      'scripts/deployment/cleanup-login-rate-limit.sql',
      'utf8'
    );

    // SQL estatico del repositorio, sin entradas del usuario.
    const result = await db.$queryRawUnsafe<
      Array<{ deleted: number }>
    >(sql);

    expect(result[0]?.deleted)
      .toBeGreaterThanOrEqual(1);

    const oldRecord =
      await db.loginRateLimit.findUnique({
        where: { key: old.key },
      });

    const recentRecord =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key: recent.key },
      });

    const activeRecord =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key: active.key },
      });

    expect(oldRecord).toBeNull();
    expect(recentRecord.attempts).toBe(5);
    expect(activeRecord.attempts).toBe(3);

    expect(
      await limiter.consumeLoginAccount(active.email)
    ).toEqual({ allowed: true });

    const updated =
      await db.loginRateLimit.findUniqueOrThrow({
        where: { key: active.key },
      });

    expect(updated.attempts).toBe(4);
  });

  it('IT10: rechaza una clave HMAC invalida', async () => {
    const { email } = newAccount();

    vi.stubEnv(
      'LOGIN_RATE_LIMIT_SECRET',
      'clave-invalida'
    );

    try {
      await expect(
        limiter.consumeLoginAccount(email)
      ).rejects.toThrow(
        'LOGIN_RATE_LIMIT_SECRET_INVALID'
      );
    } finally {
      vi.stubEnv(
        'LOGIN_RATE_LIMIT_SECRET',
        secret
      );
    }
  });
});
