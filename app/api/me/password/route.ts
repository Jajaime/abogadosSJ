import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

import { getSessionFromCookies } from '@/lib/auth.server';
import { prisma } from '@/lib/prisma';
import { exigirCsrf } from '@/lib/security/csrf';

const passwordChangeSchema = z.strictObject({
  currentPassword: z.string().min(1).max(255),
  newPassword: z.string().max(72).refine((password) =>
    password.trim().length >= 6 && Buffer.byteLength(password, 'utf8') <= 72
  ),
  confirmation: z.string().max(72),
});

export async function PATCH(request: Request) {
  try {
    const csrfError = await exigirCsrf(request);
    if (csrfError) return csrfError;

    const session = await getSessionFromCookies();
    if (!session) {
      return NextResponse.json({ error: 'Sesión requerida.' }, { status: 401 });
    }

    const parsed = passwordChangeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ingresa la contraseña actual y una nueva de al menos 6 caracteres y hasta 72 bytes.' }, { status: 400 });
    }

    const { currentPassword, newPassword, confirmation } = parsed.data;
    if (newPassword !== confirmation) {
      return NextResponse.json({ error: 'La confirmación de la contraseña no coincide.' }, { status: 400 });
    }

    const user = await prisma.usuario.findUnique({
      where: { id: session.userId },
      select: { passwordHash: true },
    });
    if (!user?.passwordHash || !await bcrypt.compare(currentPassword, user.passwordHash)) {
      return NextResponse.json({ error: 'La contraseña actual es incorrecta.' }, { status: 400 });
    }
    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      return NextResponse.json({ error: 'La nueva contraseña debe ser distinta de la actual.' }, { status: 400 });
    }

    const previousHash = user.passwordHash;
    const passwordHash = await bcrypt.hash(newPassword, 12);
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.usuario.updateMany({
        where: { id: session.userId, passwordHash: previousHash },
        data: { passwordHash },
      });
      if (result.count === 0) return false;

      await tx.session.deleteMany({
        where: { userId: session.userId, id: { not: session.sessionId } },
      });
      return true;
    });

    if (!updated) {
      return NextResponse.json({ error: 'La contraseña cambió durante la operación. Inténtalo nuevamente.' }, { status: 409 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'No se pudo cambiar la contraseña.' }, { status: 500 });
  }
}
