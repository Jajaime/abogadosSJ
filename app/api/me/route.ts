// app/api/me/route.ts
import { NextResponse } from 'next/server';
import { getSessionFromCookies } from '@/lib/auth.server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { exigirCsrf } from '@/lib/security/csrf';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    const session = await getSessionFromCookies(); // devuelve SessionInfo | null
    if (!session) {
      return NextResponse.json({ roles: [] }, { status: 200 });
    }
    const user = await prisma.usuario.findUnique({
      where: { id: session.userId },
      select: { name: true, email: true },
    });
    return NextResponse.json({ roles: session.roles ?? [], name: user?.name ?? null, email: user?.email ?? null }, { status: 200 });
  } catch {
    return NextResponse.json({ roles: [] }, { status: 200 });
  }
}

const profileSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
});

export async function PATCH(request: Request) {
  try {
    const csrfError = await exigirCsrf(request);
    if (csrfError) return csrfError;

    const session = await getSessionFromCookies();
    if (!session) {
      return NextResponse.json({ error: 'Sesión requerida' }, { status: 401 });
    }

    const profile = profileSchema.safeParse(await request.json().catch(() => null));
    if (!profile.success) {
      return NextResponse.json({ error: 'Ingresa un nombre de 1 a 120 caracteres.' }, { status: 400 });
    }

    const user = await prisma.usuario.update({
      where: { id: session.userId },
      data: { name: profile.data.name },
      select: { name: true },
    });
    return NextResponse.json(user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return NextResponse.json({ error: 'Sesión requerida' }, { status: 401 });
    }
    return NextResponse.json({ error: 'No se pudo guardar el nombre.' }, { status: 500 });
  }
}
