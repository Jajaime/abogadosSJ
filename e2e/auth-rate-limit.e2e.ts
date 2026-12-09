
import { randomUUID } from 'node:crypto';

import {
  expect,
  test,
  type Page,
} from '@playwright/test';

async function fillLogin(
  page: Page,
  email: string,
  password: string
) {
  await page.getByLabel('Correo Electrónico')
    .fill(email);

  await page.getByLabel('Contraseña')
    .fill(password);
}

async function submitLogin(page: Page) {
  const responsePromise = page.waitForResponse(
    response =>
      new URL(response.url()).pathname === '/api/login' &&
      response.request().method() === 'POST'
  );

  await page.getByRole('button', {
    name: 'Ingresar',
  }).click();

  return responsePromise;
}

test.describe('Rate limiting de autenticacion', () => {
  test('bloquea el sexto intento y conserva el limite al recargar', async ({
    page,
  }) => {
    const email =
      `e2e-limit-${randomUUID()}@example.test`;

    const password = 'clave-ficticia-de-prueba';

    await page.goto('/auth/login');

    // Primeros cinco intentos contra el backend real.
    for (let i = 0; i < 5; i++) {
      const response = await page.request.post(
        '/api/login',
        {
          data: {
            email,
            password,
            remember: false,
          },
        }
      );

      expect(response.status()).toBe(401);
    }

    // Sexto intento desde el formulario.
    await fillLogin(page, email, password);

    const response = await submitLogin(page);

    expect(response.status()).toBe(429);

    const retryAfter = Number(
      response.headers()['retry-after']
    );

    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(900);

    expect(response.headers()['cache-control'])
      .toBe('no-store');

    const warning = page.getByText(
      'Demasiados intentos de inicio de sesión',
      { exact: true }
    );

    const button = page.getByRole('button', {
      name: 'Ingresar',
    });

    await expect(warning).toBeVisible();
    await expect(button).toBeDisabled();

    await expect(
      page.getByRole('status').filter({
        hasText:
          'Demasiados intentos de inicio de sesión',
      })
    ).toContainText(/\d{1,2}:\d{2}/);

    // Recargar no debe eliminar el bloqueo del servidor.
    await page.reload();

    await fillLogin(page, email, password);

    const repeated = await submitLogin(page);

    expect(repeated.status()).toBe(429);

    await expect(warning).toBeVisible();
    await expect(button).toBeDisabled();
  });

  test('rehabilita el boton al finalizar el contador visual', async ({
    page,
  }) => {
    // Respuesta simulada para validar exclusivamente
    // el comportamiento de la interfaz.
    await page.route('**/api/login', async route => {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: {
          'Retry-After': '5',
          'Cache-Control': 'no-store',
        },
        body: JSON.stringify({
          error: 'Demasiados intentos de inicio de sesión',
        }),
      });
    });

    await page.goto('/auth/login');

    await fillLogin(
      page,
      'e2e-countdown@example.test',
      'clave-ficticia-de-prueba'
    );

    const response = await submitLogin(page);

    expect(response.status()).toBe(429);

    const button = page.getByRole('button', {
      name: 'Ingresar',
    });

    const warning = page.getByText(
      'Demasiados intentos de inicio de sesión',
      { exact: true }
    );

    await expect(warning).toBeVisible();
    await expect(button).toBeDisabled();

    await expect(button).toBeEnabled({
      timeout: 10000,
    });

    await expect(warning).not.toBeVisible();
  });
});
