import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { expect, test, type Page, type Locator } from '@playwright/test';

let db: PrismaClient | undefined;
let verified = false;
let userId = '';
let email = '';
let demandaId: number;
const password = randomBytes(24).toString('base64url');

test.beforeAll(async () => {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('DATABASE_URL ausente');
  const url = new URL(raw);
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
      url.port !== '5434' || url.username !== 'abogadossj_it' ||
      url.pathname !== '/abogadossj_it') throw new Error('Base E2E no autorizada');
  db = new PrismaClient();
  await db.$connect();
  const identity = await db.$queryRaw<Array<{ database_name: string; database_user: string }>>`
    SELECT current_database() AS database_name, current_user AS database_user
  `;
  if (identity[0]?.database_name !== 'abogadossj_it' || identity[0]?.database_user !== 'abogadossj_it') {
    throw new Error('Identidad PostgreSQL incorrecta');
  }
  verified = true;
  const user = await db.usuario.create({ data: {
    email: `e2e-demanda-${randomUUID()}@example.test`, name: 'Administrador QA demanda',
    passwordHash: await bcrypt.hash(password, 8), roles: ['admin'],
  } });
  userId = user.id;
  email = user.email;
  const demanda = await db.demanda.create({ data: {
    usuarioId: userId, nombres: 'Persona QA', apPaterno: 'Ejemplo', apMaterno: 'Prueba',
    run: '12.345.678-5', nacionalidad: 'Chilena', estadoCivil: 'Soltera',
    fechaNacimiento: new Date('1990-01-10'), correoElectronico: `qa-${randomUUID()}@example.test`,
    domicilioParticular: 'Calle Uno', nombreRazonSocial: 'Empresa QA',
    rutRazonSocial: '76.123.456-0', domicilioRazonSocial: 'Calle Dos',
    fechaInicioRelacionLaboral: new Date('2020-01-01'), fechaTerminoRelaLaboral: new Date('2025-01-01'),
    naturalezaContrato: 'Indefinido', funciones: 'Analista', lugar: 'Antofagasta', jornada: 'Completa',
    registroAsistencia: true, formaPago: 'Transferencia', liquidacionSueldo: true,
    cotizacionSalud: [], cotizacionAfp: [], cotizacionAfc: [], fuero: 'No',
    motivoTermino: 'Renuncia', finiquito: false, materias: ['Bonos'],
  } });
  demandaId = demanda.id;
});

test.afterAll(async () => {
  if (!db) return;
  try {
    if (verified && userId) {
      await db.demanda.deleteMany({ where: { usuarioId: userId } });
      await db.usuario.deleteMany({ where: { id: userId } });
    }
  } finally { await db.$disconnect(); }
});

async function login(page: Page) {
  await page.goto('/auth/login?next=%2Fpages%2Fdemanda');
  await page.getByLabel('Correo Electrónico').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/pages\/demanda\/?$/);
}

async function enter(field: Locator, value: string) {
  await field.fill(value);
  await field.blur();
}

async function invalid(field: Locator, value: string) {
  await enter(field, value);
  await expect(field).toHaveClass(/\bp-invalid\b/);
  await expect(field.locator('..').locator('small.p-error')).toBeVisible();
}

async function valid(field: Locator, raw: string, expected: string) {
  await enter(field, raw);
  await expect(field).toHaveValue(expected);
  await expect(field).not.toHaveClass(/\bp-invalid\b/);
}

test('creación: identificadores, solidarios y RadioButton', async ({ page }) => {
  await login(page);
  await page.goto('/pages/demanda/new');
  const cliente = page.locator('#run');
  const empresa = page.locator('#rutRazonSocial');
  const representante = page.locator('#runRepresentanteLegal');
  await expect(page.locator('#materia')).toHaveCount(0);
  await invalid(cliente, '12.345.678-9');
  await valid(cliente, '123456785', '12.345.678-5');
  await valid(cliente, 'AB1234567', 'AB1234567');
  await invalid(empresa, '45.645.645.645-6');
  await invalid(empresa, 'AB1234567');
  await valid(empresa, '761234560', '76.123.456-0');
  await invalid(representante, '12.345.678-9');
  await valid(representante, '6000000-k', '6.000.000-K');
  await valid(representante, '', '');

  const si = page.locator('#regAsistencia');
  const no = page.locator('#regAsistencia2');
  await page.locator('label[for="regAsistencia"]').filter({ hasText: /^Sí$/ }).click();
  await expect(si).toBeChecked();
  await expect(si).toHaveCSS('opacity', '0');
  const box = page.locator('.p-radiobutton').filter({ has: si }).locator('.p-radiobutton-box');
  const icon = box.locator('.p-radiobutton-icon');
  await expect(icon).toHaveCSS('border-radius', '50%');
  await expect(box).toHaveCSS('justify-content', 'center');
  await expect(icon).toHaveCSS('visibility', 'visible');
  await page.locator('label[for="regAsistencia2"]').click();
  await expect(no).toBeChecked();
  await expect(si).not.toBeChecked();

  await page.getByRole('button', { name: 'Agregar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Demandado Solidario' });
  await expect(dialog).toBeVisible();
  await dialog.locator('#nombreDemandadoSol').fill('Solidario QA');
  await dialog.locator('#domicilioDemandadoSol').fill('Calle Tres');
  await dialog.locator('#representanteLegalDemandadoSol').fill('Representante QA');
  const rut = dialog.locator('#rutDemandadoSol');
  const rep = dialog.locator('#runRepresentanteLegalDemandadoSol');
  await invalid(rut, '12.345.678-9');
  await valid(rep, '6000000-k', '6.000.000-K');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toBeVisible();
  await valid(rut, '761234560', '76.123.456-0');
  await invalid(rep, 'AB1234567');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toBeVisible();
  await valid(rep, '6000000-k', '6.000.000-K');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('cell', { name: 'Solidario QA', exact: true })).toBeVisible();
  await invalid(cliente, '12.345.678-9');
  await page.getByRole('button', { name: 'Registrar Demanda' }).click();
  await expect(page.getByText(/Faltan:.*RUT\/Documento del demandante inválido/)).toBeVisible();
  expect(await db!.demanda.count({ where: { usuarioId: userId } })).toBe(1);
});

test('edición: filtro de materias y rechazo de RUT inválido', async ({ page }) => {
  await login(page);
  await page.goto(`/pages/demanda/${demandaId}/edit`);
  await expect(page.locator('#run')).toHaveValue('12.345.678-5');
  const materia = page.locator('#materia');
  await materia.click();
  const filtro = page.getByPlaceholder('Buscar materia...');
  await filtro.fill('locomoción');
  await page.getByRole('option', { name: 'Asignación de locomoción', exact: true }).click();
  const elegida = page.getByRole('button', { name: 'Asignación de locomoción', exact: true });
  await expect(elegida).toBeVisible();
  await elegida.click();
  await expect(elegida).toHaveCount(0);
  await materia.click();
  await expect(filtro).toHaveValue('');
  await filtro.fill('sin-coincidencias-qa');
  await expect(page.getByText('No se encontraron materias.', { exact: true })).toBeVisible();
  await filtro.press('Escape');
  await expect(filtro).toBeHidden();
  await invalid(page.locator('#rutRazonSocial'), '12.345.678-9');
  await page.getByRole('button', { name: 'Actualizar Demanda' }).click();
  await expect(page.getByText(/Faltan:.*RUT empresa inválido/)).toBeVisible();
  const persisted = await db!.demanda.findUniqueOrThrow({ where: { id: demandaId } });
  expect(persisted.rutRazonSocial).toBe('76.123.456-0');
  expect(persisted.materias).toEqual(['Bonos']);
});
