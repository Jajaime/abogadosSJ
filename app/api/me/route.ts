// app/api/me/route.ts
import { NextResponse } from 'next/server';
import { getSessionFromCookies } from '@/lib/auth.server';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    const session = await getSessionFromCookies(); // devuelve SessionInfo | null
    if (!session) {
      return NextResponse.json({ roles: [] }, { status: 200 });
    }
    const user = await prisma.usuario.findUnique({
      where: { id: session.userId },
      select: { name: true },
    });
    return NextResponse.json({ roles: session.roles ?? [], name: user?.name ?? null }, { status: 200 });
  } catch {
    return NextResponse.json({ roles: [] }, { status: 200 });
  }
}
