
import 'server-only';

import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

import { prisma } from '@/lib/prisma';

export const LOGIN_RATE_LIMIT = {
  account: 5,
  ip: 20,
  windowSeconds: 15 * 60,
} as const;

type RateLimitScope = 'account' | 'ip';

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

function getSecret(): Buffer {
  const secret = process.env.LOGIN_RATE_LIMIT_SECRET;

  if (!secret || !/^[a-fA-F0-9]{64}$/.test(secret)) {
    throw new Error('LOGIN_RATE_LIMIT_SECRET_INVALID');
  }

  return Buffer.from(secret, 'hex');
}

function createRateLimitKey(
  scope: RateLimitScope,
  identifier: string
): string {
  return createHmac('sha256', getSecret())
    .update(`${scope}:${identifier}`, 'utf8')
    .digest('hex');
}

async function consumeAttempt(
  scope: RateLimitScope,
  identifier: string
): Promise<RateLimitResult> {
  const key = createRateLimitKey(scope, identifier);
  const limit = LOGIN_RATE_LIMIT[scope];
  const windowSeconds = LOGIN_RATE_LIMIT.windowSeconds;

  const rows = await prisma.$queryRaw<
    Array<{ attempts: number }>
  >`
    INSERT INTO "LoginRateLimit" AS rl
      ("key", "attempts", "expiresAt")
    VALUES (
      ${key},
      1,
      statement_timestamp()
        + (${windowSeconds}::integer * INTERVAL '1 second')
    )
    ON CONFLICT ("key")
    DO UPDATE SET
      "attempts" = CASE
        WHEN rl."expiresAt" <= statement_timestamp()
          THEN 1
        ELSE rl."attempts" + 1
      END,
      "expiresAt" = CASE
        WHEN rl."expiresAt" <= statement_timestamp()
          THEN EXCLUDED."expiresAt"
        ELSE rl."expiresAt"
      END
    WHERE
      rl."expiresAt" <= statement_timestamp()
      OR rl."attempts" < ${limit}
    RETURNING "attempts"
  `;

  if (rows.length > 0) {
    return { allowed: true };
  }

  const blocked = await prisma.$queryRaw<
    Array<{ retryAfterSeconds: number }>
  >`
    SELECT
      GREATEST(
        1,
        CEIL(
          EXTRACT(
            EPOCH FROM (
              "expiresAt" - statement_timestamp()
            )
          )
        )
      )::integer AS "retryAfterSeconds"
    FROM "LoginRateLimit"
    WHERE "key" = ${key}
  `;

  return {
    allowed: false,
    retryAfterSeconds: blocked[0]?.retryAfterSeconds ?? 1,
  };
}

/**
 * Consume un intento asociado a una IP previamente
 * validada y normalizada por nuestro proxy confiable.
 */
export async function consumeLoginIp(
  ip: string
): Promise<RateLimitResult> {
  if (isIP(ip) === 0) {
    throw new Error('LOGIN_CLIENT_IP_INVALID');
  }

  return consumeAttempt('ip', ip);
}

/**
 * Consume un intento asociado a una cuenta,
 * independientemente de si existe en PostgreSQL.
 */
export async function consumeLoginAccount(
  email: string
): Promise<RateLimitResult> {
  const normalizedEmail = email.trim().toLowerCase();

  if (!normalizedEmail || normalizedEmail.length > 320) {
    throw new Error('LOGIN_ACCOUNT_INVALID');
  }

  return consumeAttempt('account', normalizedEmail);
}
