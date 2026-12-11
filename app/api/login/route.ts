
import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

import { prisma } from '@/lib/prisma';

import {
  buildSessionCookies,
  createUserSession,
  revokeSession,
} from '@/lib/auth.server';

import {
  consumeLoginIp,
  consumeLoginAccount,
  type RateLimitResult,
} from '@/lib/security/login-rate-limit';

import {
  getLoginClientIp,
} from '@/lib/security/client-ip';

export const runtime = 'nodejs';

const loginSchema = z.object({
  email: z.string().email('Correo no válido').max(320),
  password: z.string()
    .min(1, 'La contraseña es obligatoria')
    .max(255),
  remember: z.boolean().optional().default(false),
});

const noStore = {
  'Cache-Control': 'no-store',
};

function rateLimitResponse(
  retryAfterSeconds: number
): NextResponse {
  return NextResponse.json(
    {
      error: 'Demasiados intentos de inicio de sesión. Inténtalo nuevamente más tarde.',
    },
    {
      status: 429,
      headers: {
        ...noStore,
        'Retry-After': String(
          Math.max(1, Math.ceil(retryAfterSeconds))
        ),
      },
    }
  );
}

async function enforceRateLimit(
  operation: () => Promise<RateLimitResult>
): Promise<NextResponse | null> {
  try {
    const result = await operation();

    if (!result.allowed) {
      return rateLimitResponse(result.retryAfterSeconds);
    }

    return null;
  } catch {
    // No registrar credenciales ni identificadores.
    console.error('[LOGIN_RATE_LIMIT_UNAVAILABLE]');

    return NextResponse.json(
      {
        error: 'Inicio de sesión temporalmente no disponible.',
      },
      {
        status: 503,
        headers: noStore,
      }
    );
  }
}

export async function POST(request: Request) {
  try {
    // 1. Limitar solicitudes por IP antes de procesar datos.
    const ipBlocked = await enforceRateLimit(() =>
      consumeLoginIp(getLoginClientIp(request))
    );

    if (ipBlocked) {
      return ipBlocked;
    }

    // 2. Validar estructura de las credenciales.
    const json = await request.json().catch(() => null);
    const parsed = loginSchema.safeParse(json);

    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((i) => i.message)
        .join(', ');

      return NextResponse.json(
        {
          error: 'Credenciales inválidas',
          detail,
        },
        {
          status: 400,
          headers: noStore,
        }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const { password, remember } = parsed.data;

    // 3. Limitar intentos asociados a la cuenta.
    const accountBlocked = await enforceRateLimit(() =>
      consumeLoginAccount(email)
    );

    if (accountBlocked) {
      return accountBlocked;
    }

    // 4. Buscar usuario.
    const user = await prisma.usuario.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        name: true,
        roles: true,
      },
    });

    if (!user?.passwordHash) {
      return NextResponse.json(
        { error: 'Credenciales inválidas' },
        {
          status: 401,
          headers: noStore,
        }
      );
    }

    // 5. Validar contraseña.
    const ok = await bcrypt.compare(
      password,
      user.passwordHash
    );

    if (!ok) {
      return NextResponse.json(
        { error: 'Credenciales inválidas' },
        {
          status: 401,
          headers: noStore,
        }
      );
    }

    // 6. Crear sesión autenticada.
    const issued = await createUserSession(
      user.id,
      user.roles ?? [],
      { remember }
    );

    // Una contraseña cambiada mientras se emitía la sesión invalida este ingreso.
    const credentials = await prisma.usuario.findUnique({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (credentials?.passwordHash !== user.passwordHash) {
      await revokeSession(issued.session.sessionId);
      return NextResponse.json({ error: 'Credenciales inválidas' }, { status: 401, headers: noStore });
    }

    const response = NextResponse.json(
      {
        ok: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          roles: issued.session.roles,
        },
      },
      {
        status: 200,
        headers: noStore,
      }
    );

    // 7. Mantener mecanismo existente de cookies.
    for (
      const cookie of buildSessionCookies(
        issued,
        { remember }
      )
    ) {
      response.cookies.set({
        name: cookie.name,
        value: cookie.value,
        httpOnly: cookie.httpOnly,
        secure: cookie.secure,
        sameSite: cookie.sameSite,
        path: cookie.path,
        ...(typeof cookie.maxAge === 'number'
          ? { maxAge: cookie.maxAge }
          : {}),
      });
    }

    return response;
  } catch (error) {
    console.error('[LOGIN_ERROR]', error);

    return NextResponse.json(
      { error: 'Error interno' },
      {
        status: 500,
        headers: noStore,
      }
    );
  }
}
