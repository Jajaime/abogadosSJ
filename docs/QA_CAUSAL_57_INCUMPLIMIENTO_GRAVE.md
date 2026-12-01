# QA — Causal 57: Incumplimiento grave de las obligaciones que impone el contrato

**Proyecto:** ABOGADOS SJ\
**Referencia jurídica:** artículo 160 N.º 7 del Código del Trabajo (identificación de la causal, no dictamen jurídico).\
**Fecha del registro:** 30 de noviembre de 2026\
**Rama:** `feature/qa-docx-57-incumplimiento-grave`\
**Commit base:** `f9bcca5` — `feat(docx): integrate incumplimiento grave case details` (27/11/2026).\
**Aplicación:** `app-abogados@10.1.1` · Next.js 16.4.6 (Turbopack) · Vitest 4.1.12.\
**Estado:** QA técnico E2–E3D aprobado dentro del alcance definido. Registro E3E preparado para incorporación y revisión; no constituye autorización de commit, merge, push ni despliegue.

## 1. Resumen ejecutivo

El trabajo consolidó la generación DOCX de la causal 57, el tratamiento de antecedentes informados, la presentación de cotizaciones previsionales y la validación de materias durante la creación, edición y generación documental. Se ejecutó una regresión conjunta de 22 suites con 335 pruebas aprobadas, sin fallos, y un build de producción aislado exitoso.

| Control | Resultado | Evidencia |
|---|---|---|
| Vitest, regresión conjunta | 335/335; 22/22 suites | 30/11/2026, 19:07:16; duración 1,73 s; código 0 |
| TypeScript | Sin errores | `npm run typecheck -- --incremental false`; código 0 |
| ESLint | 0 errores, 128 advertencias | `npm run lint`; código 0 |
| Build Next.js | Aprobado | Compilación 5,4 s; TypeScript 6,5 s; generación 27/27; código 0 |
| QA documental | Aprobado dentro del alcance | Casos sintéticos; inspección XML y representación visual mediante LibreOffice |
| Auditoría Git | PASS | 12 archivos modificados, 2 nuevos, staging vacío; `git diff --check` código 0 |
| Integridad documental | PASS | 5 archivos DOCX verificados mediante SHA256 e integridad ZIP |

Las 335 pruebas corresponden a una ejecución conjunta, no a una suma de ejecuciones repetidas. Se ejecutaron 22 de las 24 suites inventariadas (91,7 % del inventario); esta cifra no representa cobertura de líneas o ramas de código.

## 2. Alcance y decisiones funcionales

- Se conservó el flujo de creación inicial de demandas sin materias. POST acepta la omisión del campo o `[]`, rechaza elementos no textuales y textos vacíos tras saneamiento. Conserva el límite de 50 elementos, truncamiento a 120 caracteres por elemento, normalización de espacios y eliminación de duplicados.
- PUT exige un arreglo no vacío de textos no vacíos cuando se envía `materias`; rechaza entradas inválidas con HTTP 422 y código `DEMANDA_MATERIAS_REQUIRED`. Si se omite el campo, conserva la actualización parcial, incluso en demandas iniciales sin materias. El formulario exige al menos una materia al guardar una edición.
- La preparación DOCX valida las materias originales antes de serializar; impide generar documentos sin materias válidas y conserva el mecanismo de reporte de campos faltantes.
- Los antecedentes de incumplimiento grave se dividen en fragmentos no vacíos según saltos de línea, con etiqueta en el primer fragmento, comillas y puntuación de cierre. No se introducen antecedentes fácticos por ausencia de ficha.
- Las cotizaciones se presentan solo cuando hay períodos textuales informados, en orden AFC, Salud y AFP. Se omiten categorías vacías y se omite el párrafo completo si no hay períodos. La redacción atribuye los antecedentes a la parte demandante, sin constituir verificación de impago.
- La plantilla conserva títulos y secciones, formato de párrafos y presentación de materias; el título PETICIONES se condiciona a la existencia de peticiones. La negrita del párrafo de cotizaciones fue desactivada explícitamente en sus propiedades de párrafo y de texto.
- Las pruebas y documentos exportados utilizan antecedentes ficticios. Los cuatro DOCX temporales se conservan localmente en `qa-docx-preview/`, excluido mediante `.gitignore`.

### 2.1. Matriz de comportamiento de materias

| Entrada | POST | PUT | Preparación DOCX |
|---|---|---|---|
| Campo omitido | Acepta, valor `[]` | Conserva valor existente | Rechaza si falta en el registro |
| `[]` | Acepta | Rechaza | Rechaza |
| Uno o varios textos no vacíos | Acepta y normaliza | Acepta | Acepta estructuralmente |
| `null`, texto escalar u objeto en lugar de arreglo | Rechaza | Rechaza | Rechaza |
| Arreglo con números, objetos, booleanos o nulos | Rechaza | Rechaza | Rechaza |
| Arreglo con textos vacíos o solo espacios | Rechaza | Rechaza | Rechaza |

La validación es estructural y no comprueba un catálogo cerrado de materias jurídicas. POST tiene saneamiento, límites y deduplicación propios; PUT y DOCX no replican necesariamente esas reglas (validan tipo y texto no vacío con `trim()`). La aceptación estructural no garantiza que una materia sea jurídicamente procedente ni que el resto de los requisitos DOCX se cumpla. Los controles compartidos de materias, cotizaciones y plantilla tienen alcance transversal: no se modificaron deliberadamente las cláusulas jurídicas de otras causales, pero no se afirma identidad visual de todos sus documentos.

## 3. Matriz de pruebas automatizadas

| Grupo | Suite (`tests/` + nombre + `.spec.ts`) | Pruebas aprobadas |
|---|---|---:|
| E3A | demanda.incumplimiento-grave-contexto | 8 |
| E3A | demanda.incumplimiento-grave-docx-integral | 17 |
| E3A | demanda.cotizaciones-docx | 4 |
| E3A | demanda.abogado-patrocinante-docx | 7 |
| E3A | demanda.document-builder-matrix | 20 |
| E3A | demanda.document-engine | 4 |
| E3A | demanda.incumplimiento-grave-fundamentos | 3 |
| E3A | demanda.incumplimiento-grave-safe | 2 |
| E3A | demanda.resolve-termination-case | 26 |
| E3A | demanda.template-secciones | 2 |
| E3A | demanda.validate-termination-case | 15 |
| E3B.1 | demanda.incumplimiento-grave-api | 16 |
| E3B.1 | demanda.incumplimiento-grave-payload | 8 |
| E3B.1 | demanda.zod4 | 26 |
| E3B.1 | security.api-handlers | 68 |
| E3B.2 | security.authz | 57 |
| E3B.2 | security.ownership | 19 |
| E3B.2 | abogados.asignacion | 4 |
| E3B.2 | abogados.validation | 7 |
| E3B.3 | auth.remember | 2 |
| E3B.3 | security.auth-lifecycle | 13 |
| E3B.3 | security.csrf | 7 |
| | **Total (22 suites)** | **335** |

Subtotales: documental 108; demanda, API y payload 118; autorización y propiedad 87; autenticación, sesiones y CSRF 22.

Las pruebas API y de seguridad usan mocks de Prisma y, según la suite, autenticación/CSRF simulados. Las pruebas positivas del PUT simulan la actualización y consulta posterior en memoria. La suite integral genera DOCX reales con datos ficticios. El mensaje Zod por `demandaId` omitido corresponde a un escenario negativo intencional, no a un fallo.

## 4. Inventario de cambios auditado (E3D.4E)

| Archivo | Estado | Propósito |
|---|---|---|
| `.gitignore` | M | Excluir evidencias QA |
| `app/(main)/pages/demanda/_components/DemandaForm.tsx` | M | Validación de materias al editar |
| `app/api/demandas/[id]/route.ts` | M | Validación estricta PUT |
| `app/templates/template_demanda.docx` | M | Formato y contenido dinámico |
| `lib/documents/demanda/clauses/despido/disciplinario/incumplimientoGraveContexto.js` | M | Fragmentos de antecedentes |
| `lib/documents/demanda/server/generateDemandaDocx.js` | M | Validación previa a serialización |
| `lib/documents/demanda/template/buildTemplateData.js` | M | Cotizaciones y PETICIONES |
| `tests/demanda.incumplimiento-grave-api.spec.ts` | M | Casos positivos PUT |
| `tests/demanda.incumplimiento-grave-contexto.spec.ts` | M | Pruebas de fragmentos |
| `tests/demanda.zod4.spec.ts` | M | Validación estricta POST |
| `tests/security.api-handlers.spec.ts` | M | Casos API positivos y negativos |
| `types/demanda.schema.ts` | M | Esquema estricto de materias POST |
| `tests/demanda.cotizaciones-docx.spec.ts` | Nuevo | Pruebas de cotizaciones (76 líneas) |
| `tests/demanda.incumplimiento-grave-docx-integral.spec.ts` | Nuevo | Pruebas integrales DOCX (447 líneas) |

Resultado de auditoría: 14 candidatos, 12 modificados y 2 nuevos; 514 inserciones y 7 eliminaciones en archivos rastreados, más 523 líneas en las nuevas suites. Staging vacío. Sin archivos inesperados, cambios de dependencias o migraciones en el diff auditado. Este registro Markdown, si se incorpora, será el candidato número 15 (tercer archivo nuevo).

## 5. Evidencias documentales e integridad

La comparación de la plantilla con `HEAD` confirmó un único componente interno modificado (`word/document.xml`), cero componentes añadidos o eliminados, y ZIP válido en ambas versiones. El tamaño pasó de 24.076 a 23.663 bytes. El cambio localizado de negritas modificó exactamente dos propiedades del XML respecto de la versión inmediatamente anterior; los demás componentes internos permanecieron iguales.

| Archivo | SHA256 |
|---|---|
| `app/templates/template_demanda.docx` | `ef16a6b815d5bb519d6087e5350bf9695aee23ee6352d0d5eb74566575cdfd72` |
| `qa-docx-preview/qa_cotizaciones_solo_afp.docx` | `4525d329f332eacfe80cf42e68788dd4fc572c0728857521137a196db520fe73` |
| `qa-docx-preview/qa_cotizaciones_vacias.docx` | `5215df453911acdda1db3db8be0cb401b57c13656d0e38f75ecb32497f67a557` |
| `qa-docx-preview/qa_incumplimiento_grave_con_ficha.docx` | `07ce6dbfdc6e3b3f3a5748b2a2bc8bc0a00329e97f2092c8a177ef380aaa55ab` |
| `qa-docx-preview/qa_incumplimiento_grave_sin_ficha.docx` | `5215df453911acdda1db3db8be0cb401b57c13656d0e38f75ecb32497f67a557` |

Los documentos sin ficha y de cotizaciones vacías son idénticos byte a byte. La última revisión visual del caso AFP regenerado verificó cinco páginas, texto sin negrita en el párrafo correspondiente y ausencia de defectos visuales bloqueantes. Los restantes escenarios tuvieron revisión visual antes de la última corrección localizada y regresión técnica posterior; no se declara una nueva revisión visual individual de todos los archivos regenerados.

Respaldo local anterior al ajuste de negritas: `/tmp/abogados-E3D2C-les9w370`. Es temporal, no se garantiza su persistencia; conservar fuera de `/tmp` si se requiere retención permanente. Las evidencias QA están excluidas de Git y no se deben incorporar mediante `git add -f`.

## 6. Reproducción de validaciones

Ejecutar desde el repositorio local, con el servicio `web` ya disponible y las dependencias instaladas. No usar un comando genérico que ejecute todas las suites. No instalar dependencias ni ejecutar migraciones como parte de este procedimiento.

### 6.1. Regresión conjunta (lista explícita)

```bash
cd ~/proyectos/abogadosSJ
docker compose -f compose.dev.yaml exec -T \
  -e QA_DOCX_EXPORT=0 \
  web ./node_modules/.bin/vitest run \
  tests/demanda.incumplimiento-grave-contexto.spec.ts \
  tests/demanda.incumplimiento-grave-docx-integral.spec.ts \
  tests/demanda.cotizaciones-docx.spec.ts \
  tests/demanda.abogado-patrocinante-docx.spec.ts \
  tests/demanda.document-builder-matrix.spec.ts \
  tests/demanda.document-engine.spec.ts \
  tests/demanda.incumplimiento-grave-fundamentos.spec.ts \
  tests/demanda.incumplimiento-grave-safe.spec.ts \
  tests/demanda.resolve-termination-case.spec.ts \
  tests/demanda.template-secciones.spec.ts \
  tests/demanda.validate-termination-case.spec.ts \
  tests/demanda.incumplimiento-grave-api.spec.ts \
  tests/demanda.incumplimiento-grave-payload.spec.ts \
  tests/demanda.zod4.spec.ts \
  tests/security.api-handlers.spec.ts \
  tests/security.authz.spec.ts \
  tests/security.ownership.spec.ts \
  tests/abogados.asignacion.spec.ts \
  tests/abogados.validation.spec.ts \
  tests/auth.remember.spec.ts \
  tests/security.auth-lifecycle.spec.ts \
  tests/security.csrf.spec.ts
```

Esperado: 22 suites, 335 pruebas aprobadas, código 0. Se usa el binario local de Vitest (la ejecución registrada usó `npx vitest run`) para evitar descargas implícitas. `QA_DOCX_EXPORT=0` conserva los archivos QA existentes.

### 6.2. TypeScript y ESLint

```bash
docker compose -f compose.dev.yaml exec -T web npm run typecheck -- --incremental false
docker compose -f compose.dev.yaml exec -T web npm run lint
```

Esperado: ambos códigos 0; ESLint 0 errores y 128 advertencias en la versión auditada. El script de lint no incluye el directorio `tests/`.

### 6.3. Build aislado Next.js

Reutilizar la imagen del servicio web sin descargar imágenes ni instalar paquetes. Copiar el contenido del workspace a un contenedor desechable sin red, sin montajes adicionales y con entorno ficticio. `JWT_SECRETS` y `JWT_CURRENT_KID` son necesarios para la configuración de autenticación. No copiar ni utilizar archivos `.env` ni claves reales. Revisar que el workspace no contenga otros archivos de credenciales antes de copiarlo.

```bash
(
  set -e
  set -o pipefail
  CONTENEDOR_WEB="$(docker compose -f compose.dev.yaml ps -q web)"
  test -n "$CONTENEDOR_WEB"
  IMAGEN_WEB="$(docker inspect --format '{{.Image}}' "$CONTENEDOR_WEB")"

  docker compose -f compose.dev.yaml exec -T web \
    tar --exclude='./.git' --exclude='./.next' --exclude='.env*' \
        --exclude='./qa-docx-preview' --exclude='./coverage' \
        --exclude='./playwright-report' --exclude='./test-results' \
        -C /workspace -cf - . \
  | docker run --rm -i --pull=never --network none \
      --entrypoint sh "$IMAGEN_WEB" -ec '
        cd "$(mktemp -d /tmp/abogados-build.XXXXXX)"
        tar -xf -
        SECRET_QA="$(node -p "require(\"node:crypto\").randomBytes(48).toString(\"base64url\")")"
        env -i PATH="$PATH" HOME="${HOME:-/tmp}" \
          NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
          DATABASE_URL="postgresql://qa:qa@127.0.0.1:5432/qa" \
          DIRECT_URL="postgresql://qa:qa@127.0.0.1:5432/qa" \
          JWT_CURRENT_KID="qa-kid" JWT_SECRETS="qa-kid:$SECRET_QA" \
          JWT_ACCESS_TOKEN_TTL="15m" JWT_REFRESH_TOKEN_TTL="30d" \
          JWT_SESSION_REFRESH_TOKEN_TTL="1d" \
          JWT_ISSUER="qa-build" JWT_AUDIENCE="qa-build" \
          npm run build
      '
)
```

Esperado: compilación, TypeScript, recopilación de datos, generación 27/27 y optimización exitosas; código 0. Rutas críticas compiladas: `/api/demandas`, `/api/demandas/[id]`, `/api/generate_doc`, `/api/download_doc`, `/api/abogados`, `/api/auth/refresh`, `/api/auth/status`, `/pages/demanda`, `/pages/demanda/[id]/edit` y `/pages/demanda/new`. Proxy compilado. El build no prueba la ejecución real de los handlers contra PostgreSQL.

### 6.4. Auditoría Git e integridad

```bash
git branch --show-current
git log -1 --format='%h | %ad | %s' --date=iso
git diff --name-status HEAD
git ls-files --others --exclude-standard
git diff --cached --name-status
git diff --check HEAD
git check-ignore -v qa-docx-preview/*.docx
sha256sum app/templates/template_demanda.docx qa-docx-preview/*.docx
```

Comparar los hashes con la sección 5. Antes del commit, esperar staging vacío y únicamente los archivos auditados más este registro Markdown. `git diff --check` no revisa archivos nuevos no rastreados.

## 7. Incidencias resueltas y limitaciones

| Observación | Resolución / tratamiento |
|---|---|
| TS2345 en composición Zod `.pipe(requiredString(...))` | Resuelto con `z.string().transform()` y `sanitizeText()`; TypeScript y regresión conjunta posteriores aprobados. |
| Líneas en blanco adicionales en dos archivos de tests | Corregidas; `git diff --check` código 0. |
| Primer build aislado definitivo sin `JWT_SECRETS` | Corregido en el comando de entorno ficticio; segundo build aprobado sin cambios de código. |
| 128 advertencias ESLint | Mantenimiento futuro. Recuento igual a E3C; no se dispone de baseline anterior a todo el trabajo para atribuir cada advertencia. |
| Integraciones con PostgreSQL y sesiones reales | Excluidas deliberadamente: `tests/integration.postgres.spec.ts` y `tests/integration.auth-sessions.spec.ts`. Ejecutar solo en un entorno aislado autorizado. |
| Validación visual | LibreOffice, no certificación Microsoft Word; revisión complementaria recomendable antes del uso real. |
| Validación jurídica | Pendiente de abogados responsables; QA no certifica procedencia de pretensiones, fundamentos o hechos. |
| Alcance transversal | La plantilla y algunos controles son compartidos; regresión del motor aprobada, sin QA visual exhaustivo de otras causales. |
| Producción | Sin despliegue, sin smoke test real, sin prueba E2E completa con navegador y BD real en esta fase. |

## 8. Estado del roadmap y próximos hitos

E2 y E3A–E3D.4E: 14 de 15 actividades del roadmap desglosado aprobadas. E3E: pendiente de comprobar la incorporación de este documento y formalizar el cierre técnico. No se ejecutaron commits, push, migraciones, actualizaciones de dependencias ni operaciones sobre demandas reales de PostgreSQL durante esta fase de QA según el procedimiento y las salidas registradas.

Próximos pasos, sujetos a autorización separada:

1. Verificar este registro Markdown y el inventario final de 15 candidatos.
2. Formalizar cierre técnico E3E (sin confundirlo con aprobación jurídica o de producción).
3. Preparar commit y revisión del conjunto de cambios cuando se autorice.
4. Antes de un eventual despliegue, planificar pruebas de integración en BD aislada, revisión jurídica y compatibilidad Microsoft Word, y validación funcional en ambiente controlado.

**Fuente del registro:** salidas de terminal y evidencias QA compartidas durante E2–E3D, incluida la regresión conjunta, el build aislado final y la auditoría Git del 30/11/2026. El documento resume esas evidencias; no constituye una ejecución independiente de los comandos ni una aprobación legal.
