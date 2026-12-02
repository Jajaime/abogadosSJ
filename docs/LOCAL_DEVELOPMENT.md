# ABOGADOS SJ - Manual de desarrollo local

## 1. Objetivo

Establecer el procedimiento de desarrollo, validación
y administración local de ABOGADOS SJ.

El ambiente principal utiliza VS Code conectado a WSL,
con ejecución de la aplicación mediante Docker Compose.

## 2. Versiones de referencia

| Componente | Version |
|---|---|
| Node.js | 22.23.5 |
| npm | 10.9.9 |
| Next.js | 16.4.6 |
| React | 19.3.1 |
| PrimeReact | 10.9.9 |
| TypeScript | 5.9.3 |
| ESLint | 9.37.0 |
| Prettier | 2.8.8 |
| Prisma | 6.19.3 |
| PostgreSQL | 16 |
| Vitest | 4.1.12 |

Las versiones efectivas de dependencias deben obtenerse
del package-lock.json y del ambiente instalado.

## 3. Arquitectura local

Proyecto Docker: abogadossj-dev

Servicios:

- web: aplicación Next.js.
- db: PostgreSQL.

Archivo principal: compose.dev.yaml.

Dirección local:

http://localhost:3003

PostgreSQL no publica puertos hacia el host.

Volúmenes persistentes:

- abogadossj-dev_postgres_data
- abogadossj-dev_node_modules
- abogadossj-dev_next_cache

Las dependencias de WSL y Docker son independientes,
pero deben mantenerse sincronizadas con el lockfile.

## 4. Inicio del trabajo diario

    cd ~/proyectos/abogadosSJ
    nvm use
    abogadossj start
    code .

Node.js se selecciona mediante .nvmrc.

No modificar la versión global predeterminada de NVM
para otros proyectos.

## 5. Comandos administrativos

| Comando | Funcion |
|---|---|
| abogadossj start | Iniciar servicios |
| abogadossj stop | Detener servicios |
| abogadossj restart | Reiniciar solamente web |
| abogadossj status | Consultar contenedores |
| abogadossj logs | Seguir registros web |
| abogadossj shell | Abrir terminal web |
| abogadossj check | TypeScript y ESLint |
| abogadossj test | Pruebas unitarias aisladas |
| abogadossj audit | Auditoria npm |
| abogadossj build | Compilacion aislada |
| abogadossj backup | Respaldo cifrado |
| abogadossj help | Consultar ayuda |

El comando start utiliza --no-recreate.

Los cambios de imágenes, dependencias o configuración
Docker requieren un procedimiento explícito de actualización.

El comando shell tiene acceso a la base habitual.
Utilizarlo con precaución.

## 6. Scripts administrativos

Scripts mantenidos en el repositorio:

    scripts/development/abogadossj.sh
    scripts/development/backup.sh

Accesos locales:

    ~/bin/abogadossj
    ~/bin/abogadossj-backup

Los accesos locales delegan la ejecución a los scripts
del repositorio.

Si la rama Git seleccionada no contiene los scripts,
los comandos locales no estarán disponibles.

También es posible invocar directamente:

    ./scripts/development/abogadossj.sh help

## 7. Validaciones de calidad

Antes de finalizar una funcionalidad:

    abogadossj check
    abogadossj test

Para auditoría de dependencias:

    abogadossj audit

Para compilación productiva local:

    abogadossj build

ESLint se ejecuta con --quiet, por lo que este control
no constituye una revisión de todas las advertencias.

El comando build utiliza un ambiente aislado.

Validación realizada el 02-12-2026:

- Next.js 16.4.6 con Turbopack.
- Compilación productiva satisfactoria.
- Validación TypeScript satisfactoria.
- Generación estática: 27/27.
- Código de salida: 0.
- Sin contenedores temporales restantes.

## 8. Estrategia de pruebas

Las pruebas unitarias utilizan:

- Copia temporal del código actual.
- Contenedor Docker temporal.
- Red deshabilitada mediante --network none.
- Dependencias montadas en modo de solo lectura.
- Variables JWT temporales.
- DATABASE_URL ficticia.
- Exclusión de archivos de entorno privados.

Se utiliza el cargador runner de Vitest y se desactiva
la caché para evitar escrituras en node_modules.

Referencia validada al 02-12-2026:

- 22 suites unitarias.
- 335 pruebas aprobadas.
- 0 pruebas fallidas.

Las pruebas de integración PostgreSQL y las pruebas E2E
deben ejecutarse mediante su ambiente independiente.

Archivo de integración:

    compose.integration.yaml

Base de integración: abogadossj_it.
Puerto de integración: 5434 en localhost.

No ejecutar pruebas de integración sobre abogadossj_dev.

## 9. Prisma y migraciones

Prisma ORM y Prisma Client deben mantener versiones
compatibles.

Antes de modificar el esquema:

1. Revisar el impacto de los cambios.
2. Contar con un respaldo recuperable.
3. Preparar la migración.
4. Validar en un ambiente aislado.
5. Revisar el SQL generado.
6. Versionar esquema y migración.

No ejecutar automáticamente:

    prisma migrate reset
    prisma db push --force-reset
    npm run seed

No utilizar la base habitual para pruebas destructivas.

## 10. Variables de entorno

Archivos privados del ambiente:

    .env.docker
    .env.integration
    .env.local

Plantillas versionadas:

    .env.docker.example
    .env.integration.example

Los archivos privados deben conservar permisos 600
y permanecer excluidos de Git.

Para nuevas instalaciones, reemplazar los marcadores
de las plantillas con credenciales independientes.

Las claves JWT deben ser aleatorias y cumplir los
requisitos del sistema de autenticación.

No reutilizar las credenciales de PostgreSQL,
integración, JWT o cifrado de respaldos.

No sobrescribir los archivos de entorno existentes.

La instalación limpia desde las plantillas requiere
todavía una validación independiente.

## 11. Respaldos

Directorio de respaldos cifrados:

    ~/.local/share/abogadossj-backups/

El nuevo mecanismo utiliza:

- pg_dump en formato custom.
- Cifrado GPG AES256.
- Contraseña solicitada desde la terminal.
- Confirmación de contraseña.
- SHA256.
- Permisos privados.
- Bloqueo de respaldos simultáneos.
- Limpieza de archivos temporales.

Prueba de cifrado con datos ficticios:

    abogadossj-backup --self-test

Este procedimiento fue validado correctamente.

Comando de respaldo PostgreSQL:

    abogadossj backup

El flujo completo del nuevo comando de respaldo aún
requiere validación antes de utilizarlo como mecanismo
habitual.

No confundir una validación de lectura del archivo
con una prueba efectiva de restauración.

La contraseña de cifrado debe conservarse de manera
segura e independiente del respaldo.

No eliminar los respaldos históricos sin autorización
y sin verificar la existencia de copias recuperables.

Los respaldos locales no reemplazan una estrategia
de copias independientes fuera del equipo.

## 12. Visual Studio Code

Extensiones recomendadas:

- ESLint
- Prettier
- Prisma
- EditorConfig

Configuraciones:

    .vscode/settings.json
    .vscode/extensions.json
    .vscode/tasks.json

Tareas disponibles:

- ASJ: Estado
- ASJ: Logs Web
- ASJ: Typecheck
- ASJ: Lint
- ASJ: Validar codigo

DevContainer se mantiene como alternativa opcional.

Su configuración fue validada estructuralmente,
pero no se ha probado su apertura efectiva.

## 13. Flujo Git

Para cada nueva funcionalidad:

1. Trabajar desde una rama independiente.
2. Implementar los cambios.
3. Ejecutar las validaciones correspondientes.
4. Revisar git status y git diff.
5. Crear commits específicos.
6. Publicar la rama.
7. Crear Pull Request.
8. Verificar los controles CI.
9. Integrar a main una vez aprobado.

No incorporar credenciales ni información de clientes
a los commits.

## 14. Protección de otros proyectos

ABOGADOS SJ debe permanecer independiente de Tunupa Data
y de cualquier otro proyecto Docker del equipo.

No ejecutar operaciones globales destructivas:

    docker system prune --volumes
    docker volume prune

No utilizar docker compose down -v sobre el ambiente
habitual.

Identificar siempre el proyecto y archivo Compose.

## 15. Alcance y validaciones pendientes

Este manual corresponde al ambiente local WSL.

No constituye un manual de producción o despliegue VPS.

Pendientes de validación:

- Flujo completo del nuevo respaldo PostgreSQL.
- Restauración aislada de un respaldo nuevo.
- Instalación limpia desde las plantillas.
- Apertura efectiva de DevContainer.
- Comprobaciones visuales de extensiones pendientes.
- Fast Refresh efectivo en el navegador.

La detección y recompilación de cambios desde WSL
ya fue validada mediante solicitudes HTTP.
