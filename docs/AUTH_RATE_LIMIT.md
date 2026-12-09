
# SJ Abogados - Rate limiting de autenticación

## 1. Objetivo

Reducir el riesgo de ataques de fuerza bruta y abuso
del endpoint de autenticación POST /api/login.

La implementación reutiliza PostgreSQL y Prisma,
sin incorporar Redis ni nuevos servicios Docker.

## 2. Política de seguridad

| Parámetro | Configuración |
|---|---|
| Límite por cuenta | 5 intentos |
| Límite por IP | 20 intentos |
| Ventana | 15 minutos |
| Algoritmo | Ventana fija |
| Identificadores | HMAC-SHA256 |
| Persistencia | PostgreSQL |
| Respuesta de bloqueo | HTTP 429 |
| Encabezado | Retry-After |
| Cache-Control | no-store |

Los límites contabilizan los intentos admitidos,
incluyendo autenticaciones exitosas.

Los intentos rechazados no prolongan la ventana
de bloqueo correspondiente.

El control por IP se realiza antes de procesar
el cuerpo de la solicitud.

El control por cuenta se realiza después de validar
y normalizar el correo electrónico.

## 3. Componentes

- lib/security/client-ip.ts
- lib/security/login-rate-limit.ts
- app/api/login/route.ts
- app/(full-page)/auth/login/LoginClient.tsx
- prisma/schema.prisma

## 4. Modelo de datos

Tabla: LoginRateLimit.

Campos:

- key: identificador HMAC de 64 caracteres.
- attempts: contador de intentos.
- expiresAt: fecha de expiración.

La tabla dispone de un índice sobre expiresAt.

No almacena directamente correos electrónicos
ni direcciones IP.

Las operaciones de actualización son atómicas
y se ejecutan mediante PostgreSQL.

## 5. Gestión de secretos

Variable requerida:

    LOGIN_RATE_LIMIT_SECRET

Debe contener 32 bytes representados mediante
64 caracteres hexadecimales.

Generación:

    openssl rand -hex 32

La generación debe realizarse en un entorno privado.

Cada ambiente debe utilizar una clave independiente.

La clave debe conservarse entre reinicios y despliegues.
Su rotación provoca que los contadores anteriores
dejen de ser reconocidos.

No incorporar claves reales al repositorio.

### Desarrollo

Archivo privado:

    .env.docker

Plantilla:

    .env.docker.example

### Producción

Archivo privado:

    /opt/tunupadata/config/sj-abogados/.env.vps

Plantilla:

    .env.vps.example

### Integración y CI

Las pruebas utilizan claves temporales independientes.

## 6. Identificación del cliente

En desarrollo, el limitador utiliza la IP 127.0.0.1.

En producción, la aplicación requiere el encabezado
X-SJ-Client-IP proporcionado por Caddy.

El proxy debe sobrescribir cualquier valor recibido
desde el cliente con la IP de la conexión remota.

La aplicación no utiliza directamente X-Forwarded-For
como fuente de identidad.

El servicio web no debe publicar directamente
su puerto hacia Internet.

La configuración del proxy y la resistencia a
encabezados falsificados deben validarse antes
de habilitar la nueva versión en producción.

## 7. Respuestas HTTP

- 200: autenticación exitosa.
- 400: solicitud inválida.
- 401: credenciales incorrectas.
- 429: límite de intentos alcanzado.
- 503: servicio de rate limiting no disponible.
- 500: error interno.

Las respuestas no deben revelar si una cuenta existe.

La interfaz presenta un contador regresivo
y deshabilita temporalmente el botón Ingresar.

El bloqueo efectivo se controla desde el servidor.

## 8. Migración PostgreSQL

Migración:

    20261204184259_add_login_rate_limit

La migración crea la tabla LoginRateLimit
y su índice de expiración.

No modifica las tablas de usuarios, demandas,
documentos ni sesiones existentes.

Antes de aplicar la migración en ambientes
persistentes se debe generar un respaldo.

## 9. Mantenimiento periódico

Archivos:

    scripts/deployment/cleanup-login-rate-limit.sql
    scripts/deployment/cleanup-rate-limit-vps.sh
    infrastructure/systemd/sj-rate-limit-cleanup.service
    infrastructure/systemd/sj-rate-limit-cleanup.timer

Política:

- Ejecución horaria.
- Conservación de ventanas activas.
- Conservación de registros expirados durante 24 horas.
- Eliminación máxima de 10000 registros por ejecución.
- Bloqueo compartido con operaciones PostgreSQL.
- Registro de resultados mediante systemd journal.

La instalación y activación en el VPS requieren
validación supervisada.

## 10. Validaciones realizadas

Fecha de referencia: 2026-12-09.

| Control | Resultado |
|---|---|
| Pruebas unitarias | 362 aprobadas |
| Integración PostgreSQL | 21 aprobadas |
| Playwright E2E | 7 aprobadas |
| Migraciones Prisma | 24 aplicadas |
| Validación funcional manual | Pendiente de confirmación |
| Total de pruebas automatizadas | 390 aprobadas |

Archivos de pruebas:

    tests/security.client-ip.spec.ts
    tests/security.auth-lifecycle.spec.ts
    tests/integration.rate-limit.spec.ts
    e2e/auth-rate-limit.e2e.ts

Las pruebas de integración y E2E utilizan
la base temporal abogadossj_it.

No deben ejecutarse sobre las bases habituales.

## 11. Despliegue en producción

Esta versión requiere un despliegue supervisado.

El mecanismo CD actual protege los cambios de esquema,
migraciones y configuración Docker Compose.

No eliminar ni deshabilitar permanentemente
dichos controles.

Requisitos previos:

1. Aprobar los cuatro jobs obligatorios de CI.
2. Preparar un procedimiento supervisado compatible
   con el despliegue y rollback existentes.
3. Pausar temporalmente el timer de despliegue SJ.
4. Generar y verificar respaldos.
5. Configurar la clave HMAC privada.
6. Configurar y validar el encabezado IP en Caddy.
7. Aplicar la migración supervisada.
8. Verificar permisos del rol PostgreSQL del aplicativo.
9. Desplegar la imagen autorizada.
10. Validar autenticación, rate limiting y persistencia.
11. Instalar y validar el mantenimiento periódico.
12. Verificar continuidad de los servicios Tunupa Data.
13. Registrar el estado de la versión y rollback.
14. Reactivar el mecanismo CD.

La restauración de una base de datos no debe
realizarse automáticamente como parte de un
rollback de la aplicación.

## 12. Limitaciones y mejoras pendientes

- El límite global por cuenta puede permitir
  bloqueos temporales provocados por terceros.
- Evaluar límites específicos para prefijos IPv6.
- Evaluar diferencias temporales de respuesta entre
  cuentas existentes e inexistentes.
- Validar comportamiento detrás del proxy real.
- Validar persistencia del bloqueo tras reiniciar web.
- Validar permisos y autenticación del mantenimiento.
- Evaluar crecimiento de la tabla bajo carga sostenida.

El rate limiter reduce el riesgo de fuerza bruta,
pero no sustituye una política robusta de contraseñas,
monitoreo de seguridad ni autenticación multifactor.

## 13. Estado

Implementación y pruebas locales aprobadas.

Validación CI, despliegue supervisado y activación
en producción pendientes.
