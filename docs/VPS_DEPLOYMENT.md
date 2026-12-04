# SJ Abogados - Infraestructura DevOps

## 1. Arquitectura

- Aplicativo Next.js.
- PostgreSQL 16.
- Prisma ORM.
- Docker y Docker Compose.
- Caddy como proxy inverso HTTPS.
- GitHub Actions para integracion continua.
- systemd para despliegues y respaldos automaticos.

## 2. Flujo de desarrollo

1. Crear rama desde main.
2. Implementar y validar los cambios.
3. Crear Pull Request.
4. Aprobar los controles CI obligatorios.
5. Integrar los cambios a main.
6. El VPS consulta la version aprobada.
7. Se genera un respaldo PostgreSQL.
8. Se construye y despliega la imagen versionada.
9. Se verifica la salud del aplicativo.

## 3. Controles CI obligatorios

- Quality and Security.
- PostgreSQL Integration.
- Playwright E2E.
- Docker Build and Smoke Test.

## 4. Comandos administrativos

Consultar estado:

    sudo /usr/local/sbin/sj-deploy --status

Validar una actualizacion:

    sudo /usr/local/sbin/sj-deploy --check

Despliegue supervisado:

    sudo /usr/local/sbin/sj-deploy --deploy

Recuperar la version anterior:

    sudo /usr/local/sbin/sj-deploy --rollback

## 5. Servicios systemd

- sj-deploy.service
- sj-deploy.timer
- sj-db-backup.service
- sj-db-backup.timer

El despliegue consulta nuevas versiones periodicamente.
Los respaldos PostgreSQL se programan diariamente
a las 04:00 en la zona America/Santiago.

## 6. Seguridad y recuperacion

- Las imagenes Docker se identifican mediante SHA de Git.
- La identidad real de cada imagen se registra.
- Las credenciales permanecen fuera del repositorio.
- PostgreSQL no publica puertos hacia Internet.
- El despliegue exige CI aprobado.
- Las migraciones Prisma requieren revision supervisada.
- El rollback de la aplicacion no restaura PostgreSQL.
- Un rollback manual pausa el despliegue automatico.
- Los respaldos se verifican mediante SHA-256.
- Las operaciones interrumpidas requieren revision.

## 7. Restricciones

No ejecutar eliminaciones globales de imagenes Docker
sin verificar las versiones necesarias para rollback.

No incorporar credenciales, datos de clientes ni
respaldos de bases de datos al repositorio.

Los cambios de los scripts administrativos requieren
revision e instalacion supervisada en el VPS.

## 8. Validaciones iniciales

Fecha: 2026-12-04.

- Restauracion aislada PostgreSQL: exitosa.
- Primer despliegue supervisado: exitoso.
- Rollback manual: exitoso.
- Pausa automatica posterior al rollback: exitosa.
- Recuperacion de ultima version: exitosa.
- Respaldo diario programado: exitoso.
- Continuidad de servicios compartidos: verificada.

Pendientes:

- Validacion integral del despliegue automatico.
- Prueba controlada de rollback automatico ante fallos.
- Politica de retencion de respaldos.
- Copias externas cifradas.
- Fortalecimiento final de seguridad.
