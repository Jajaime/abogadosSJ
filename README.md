# ABOGADOS SJ

Plataforma de gestión de demandas laborales y generación
de documentos jurídicos.

## Tecnologías

- Next.js
- React
- TypeScript
- PrimeReact / Sakai
- Prisma ORM
- PostgreSQL
- Docker Compose
- Vitest
- Playwright
- GitHub Actions

## Ambiente de desarrollo

El desarrollo local se realiza mediante WSL, Visual Studio
Code y Docker Compose.

Node.js está definido en el archivo `.nvmrc`.

### Inicio rápido

Para un ambiente previamente configurado:

    cd ~/proyectos/abogadosSJ
    nvm use
    abogadossj start
    code .

Aplicación local:

http://localhost:3003

### Comandos principales

    abogadossj status
    abogadossj logs
    abogadossj check
    abogadossj test
    abogadossj audit
    abogadossj help

Las pruebas unitarias se ejecutan en un contenedor
aislado, sin acceso a la base de datos habitual.

## Documentación

- [Seguridad - Rate limiting de autenticación](docs/AUTH_RATE_LIMIT.md)

- [Manual de desarrollo local](docs/LOCAL_DEVELOPMENT.md)
- [QA causal 5.7 - Incumplimiento grave](docs/QA_CAUSAL_57_INCUMPLIMIENTO_GRAVE.md)

## Referencias técnicas

- https://nextjs.org/docs
- https://primereact.org/templates/sakai
- https://sakai.primereact.org/documentation

## Seguridad

No incorporar credenciales, archivos de entorno privados,
respaldos ni información jurídica de clientes al repositorio.

Las bases de datos de desarrollo e integración deben
mantenerse separadas.
