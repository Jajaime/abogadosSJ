#!/usr/bin/env bash

# SJ Abogados - Despliegue versionado desde main.
# Despliegue supervisado o automatico, sin migraciones automaticas.

set -Eeuo pipefail
umask 077

readonly REPO="/opt/tunupadata/app/sj-abogados"
readonly DEPLOY_USER="tunupaadmin"

readonly ENV_FILE="/opt/tunupadata/config/sj-abogados/.env.vps"

readonly CI_GATE="/usr/local/libexec/sj-check-github-ci"

readonly STATE="/var/lib/sj-abogados/deployment"

readonly BACKUPS="/opt/tunupadata/backups/sj-abogados/database"

readonly SJ_LOCK="/run/lock/sj-deploy.lock"

readonly SHARED_LOCK="/run/lock/tunupa-deploy.lock"

readonly DB_LOCK="$BACKUPS/.sj-operation.lock"

readonly SJ_URL="https://sj-demo.tunupadata.cl"

MODE="${1:---check}"

log() {
    printf '[%s] %s\n' \
        "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
    log "ERROR: $*" >&2
    exit 1
}

case "$MODE" in
    --status|--check|--deploy|--auto|--rollback) ;;
    *) fail "Uso: $0 --status|--check|--deploy|--auto|--rollback" ;;
esac

(( EUID == 0 )) || fail "Ejecutar mediante sudo"

git_user() {
    runuser -u "$DEPLOY_USER" -- git -C "$REPO" "$@"
}

compose() {
    local tag="$1"
    shift

    env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
        HOME=/root SJ_RELEASE_TAG="$tag" docker compose \
        --project-name sj-app \
        --project-directory "$REPO" \
        --env-file "$ENV_FILE" \
        -f "$COMPOSE_FILE" "$@"
}

http_code() {
    curl -sS --max-time 20 \
        -o /dev/null -w '%{http_code}' "$1"
}

health() {
    docker inspect \
        --format '{{.State.Health.Status}}' "$1"
}

verify_services() {
    [[ "$(health sj-web)" == "healthy" ]] || return 1
    [[ "$(health sj-db)" == "healthy" ]] || return 1

    # Comprobar conexion real Prisma / PostgreSQL.
    docker exec sj-web node -e '
        const { PrismaClient } = require("@prisma/client");
        const prisma = new PrismaClient();

        prisma.usuario.count()
            .then(() => console.log("OK: Prisma"))
            .catch(() => { process.exitCode = 1; })
            .finally(() => prisma.$disconnect());
    ' || return 1

    # Comprobar comunicacion entre Caddy y Next.js.
    docker exec caddy-test-caddy-1 \
        wget -q -O /dev/null \
        http://sj-web:3000/auth/login || return 1

    # Login accesible directamente mediante HTTPS.
    [[ "$(http_code "$SJ_URL/auth/login")" == "200" ]] \
        || return 1

    # Las demandas requieren una sesion autenticada.
    [[ "$(http_code "$SJ_URL/api/demandas")" == "401" ]] \
        || return 1

    [[ "$(http_code https://tunupadata.cl)" == "200" ]] \
        || return 1

    [[ "$(http_code https://app.tunupadata.cl)" == "200" ]] \
        || return 1
}

active_image() {
    docker inspect sj-web \
        --format '{{.Config.Image}}'
}

active_image_id() {
    docker inspect sj-web --format '{{.Image}}'
}

image_id() {
    docker image inspect "$1" --format '{{.Id}}'
}

write_state() {
    local name="$1" tmp
    shift
    tmp=$(mktemp "$STATE/.state-XXXXXXXX") || return 1
    if ! printf '%s\n' "$@" > "$tmp" ||
       ! mv -T -- "$tmp" "$STATE/$name"; then
        rm -f -- "$tmp"
        return 1
    fi
    sync -f "$STATE" || return 1
}

configured_tag() {
    awk -F= '$1=="SJ_RELEASE_TAG" {print $2}' "$ENV_FILE"
}

persist_tag() {
    runuser -u "$DEPLOY_USER" -- python3 \
        - "$ENV_FILE" "$1" <<'PY'
import os
import re
import sys
import tempfile
from pathlib import Path

path = Path(sys.argv[1])
tag = sys.argv[2]

if not re.fullmatch(r"[a-f0-9]{12}", tag):
    raise SystemExit("Etiqueta invalida")

content = path.read_text(encoding="utf-8")

content, count = re.subn(
    r"(?m)^SJ_RELEASE_TAG=.*$",
    f"SJ_RELEASE_TAG={tag}",
    content,
)

if count != 1:
    raise SystemExit("SJ_RELEASE_TAG invalido o duplicado")

fd, tmp = tempfile.mkstemp(
    prefix=".env.vps-",
    dir=path.parent,
)

try:
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        os.fchmod(output.fileno(), 0o600)
        output.write(content)
        output.flush()
        os.fsync(output.fileno())

    os.replace(tmp, path)
finally:
    if os.path.exists(tmp):
        os.unlink(tmp)
PY
}

latest_backup() {
    find "$BACKUPS/daily" \
        -mindepth 1 -maxdepth 1 \
        -type d -name 'sj-daily-*' \
        -printf '%f\n' | sort | tail -n 1
}

install -d -o root -g root -m 700 "$STATE"

if [[ "$MODE" == "--status" ]]; then
    log "Repositorio: $(git_user rev-parse --short=12 HEAD)"
    log "Imagen activa: $(active_image)"
    log "Etiqueta configurada: $(configured_tag)"

    docker ps --filter name=sj- \
        --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'

    systemctl is-active sj-db-backup.timer

    for file in current.sha previous.sha current.image-id previous.image-id last-backup failed.sha hold-auto; do
        if [[ -f "$STATE/$file" ]]; then
            log "$file: $(cat "$STATE/$file")"
        fi
    done

    if [[ -f "$STATE/pending-release" ]]; then
        log "ALERTA: existe un despliegue pendiente de revision"
        cat "$STATE/pending-release"
    fi

    exit 0
fi

# No permitir dos despliegues SJ simultaneos.
exec 9>>"$SJ_LOCK"
if ! flock -n 9; then
    if [[ "$MODE" == "--auto" ]]; then
        log "SKIP: Otro despliegue SJ activo"
        exit 0
    fi
    fail "Otro despliegue SJ esta activo"
fi

# Si existe una operacion interrumpida, detenerse.
[[ ! -e "$STATE/pending-release" ]] \
    || fail "Existe un despliegue pendiente de revision"

if [[ "$MODE" == "--auto" && -f "$STATE/hold-auto" ]]; then
    log "SKIP: CD pausado por rollback manual"
    exit 0
fi

# Preflight.
[[ -x "$CI_GATE" ]] || fail "Compuerta CI no instalada"

[[ "$(git_user branch --show-current)" == "main" ]] \
    || fail "El VPS debe permanecer en main"

[[ -z "$(git_user status --porcelain)" ]] \
    || fail "El repositorio tiene cambios pendientes"

[[ -f "$ENV_FILE" ]] || fail "No existe .env.vps"

[[ "$(stat -c '%a' "$ENV_FILE")" == "600" ]] \
    || fail "Permisos incorrectos en .env.vps"

systemctl is-active --quiet sj-db-backup.timer \
    || fail "Temporizador de respaldo inactivo"

if [[ "$MODE" == "--rollback" ]]; then
    [[ "$(health sj-db)" == "healthy" ]] \
        || fail "PostgreSQL no saludable"
else
    verify_services || fail "Servicios actuales no saludables"
fi

# Identificar la version REAL desplegada.
OLD_IMAGE=$(active_image)

[[ "$OLD_IMAGE" =~ ^sj-web:([a-f0-9]{12})$ ]] \
    || fail "Imagen activa sin etiqueta de commit"

OLD_TAG="${BASH_REMATCH[1]}"

[[ "$(configured_tag)" == "$OLD_TAG" ]] \
    || fail "Imagen activa y .env.vps no coinciden"

OLD_SHA=$(git_user rev-parse --verify "${OLD_TAG}^{commit}")

[[ "${OLD_SHA:0:12}" == "$OLD_TAG" ]] \
    || fail "No se pudo identificar el commit desplegado"

OLD_ID=$(active_image_id)
[[ "$OLD_ID" =~ ^sha256:[a-f0-9]{64}$ ]] \
    || fail "ID de imagen activa invalido"
[[ "$(image_id "$OLD_IMAGE")" == "$OLD_ID" ]] \
    || fail "La etiqueta anterior no identifica la imagen activa"
if [[ -e "$STATE/current.sha" || -e "$STATE/current.image-id" ]]; then
    [[ -s "$STATE/current.sha" && -s "$STATE/current.image-id" ]] \
        || fail "Estado de imagen actual incompleto"
    [[ "$(cat "$STATE/current.sha")" == "$OLD_SHA" &&
       "$(cat "$STATE/current.image-id")" == "$OLD_ID" ]] \
        || fail "Imagen activa no coincide con el estado registrado"
fi

# Seleccionar el destino.
PROTECTED_PATHS=(
    prisma/schema.prisma
    prisma/migrations
    prisma.config.ts
    compose.vps-app.yaml
    .env.vps.example
)

git_user diff --quiet "$OLD_SHA" HEAD -- "${PROTECTED_PATHS[@]}" \
    || fail "Checkout y version activa tienen infraestructura distinta"

if [[ "$MODE" == "--rollback" ]]; then
    [[ -s "$STATE/current.sha" && -s "$STATE/previous.sha" ]] \
        || fail "No existe una version anterior registrada"

    [[ "$(cat "$STATE/current.sha")" == "$OLD_SHA" ]] \
        || fail "Estado registrado e imagen activa no coinciden"

    TARGET_SHA=$(cat "$STATE/previous.sha")

    [[ "$TARGET_SHA" =~ ^[a-f0-9]{40}$ ]] \
        || fail "SHA anterior invalido"

    [[ "$TARGET_SHA" != "$OLD_SHA" ]] \
        || fail "La version anterior ya esta activa"

    git_user cat-file -e "${TARGET_SHA}^{commit}"

    TARGET_TAG="${TARGET_SHA:0:12}"

    [[ -s "$STATE/previous.image-id" ]] \
        || fail "Falta ID de imagen anterior registrado"
    [[ "$(image_id "sj-web:$TARGET_TAG")" == "$(cat "$STATE/previous.image-id")" ]] \
        || fail "Imagen anterior ausente o etiqueta reasignada"

else
    log "Consultando origin/main"

    git_user fetch --no-tags origin \
        refs/heads/main:refs/remotes/origin/main

    TARGET_SHA=$(git_user rev-parse refs/remotes/origin/main)
    TARGET_TAG="${TARGET_SHA:0:12}"

    if [[ "$OLD_SHA" == "$TARGET_SHA" ]]; then
        log "SIN CAMBIOS: ultima version desplegada"
        exit 0
    fi

    if [[ "$MODE" == "--auto" && -f "$STATE/failed.sha" ]] &&
       [[ "$(cat "$STATE/failed.sha")" == "$TARGET_SHA" ]]; then
        log "SKIP: Version previamente fallida"
        exit 0
    fi

    git_user merge-base --is-ancestor "$OLD_SHA" "$TARGET_SHA" \
        || fail "El commit destino no es fast-forward"

    git_user merge-base --is-ancestor HEAD "$TARGET_SHA" \
        || fail "La rama local no puede avanzar de forma segura"

    if "$CI_GATE" "$TARGET_SHA"; then
        log "CI aprobada"
    else
        rc=$?
        if [[ "$MODE" == "--auto" && "$rc" == "2" ]]; then
            log "SKIP: CI pendiente o no aprobada"
            exit 0
        fi
        fail "GitHub Actions no ha aprobado esta version"
    fi

    AVAILABLE_KB=$(df -Pk "$STATE" | awk 'NR==2 {print $4}')
    MEMORY_KB=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)

    (( AVAILABLE_KB >= 10 * 1024 * 1024 )) \
        || fail "Menos de 10 GiB libres"

    (( MEMORY_KB >= 4 * 1024 * 1024 )) \
        || fail "Menos de 4 GiB de RAM disponible"
fi

log "Version activa: $OLD_TAG"
log "Version destino: $TARGET_TAG"

if ! git_user diff --quiet "$OLD_SHA" "$TARGET_SHA" -- "${PROTECTED_PATHS[@]}"; then
    git_user diff --name-only "$OLD_SHA" "$TARGET_SHA" -- "${PROTECTED_PATHS[@]}"
    fail "Cambios de esquema o infraestructura: revision manual"
fi

# Coordinar las operaciones mutantes con Tunupa Data.
if [[ "$MODE" != "--check" ]]; then
    exec 8>>"$SHARED_LOCK"
    if ! flock -n 8; then
        if [[ "$MODE" == "--auto" ]]; then
            log "SKIP: Tunupa Data tiene un despliegue activo"
            exit 0
        fi
        fail "Tunupa Data tiene un despliegue activo"
    fi
fi

BUILD_DIR=$(mktemp -d "$STATE/build-XXXXXXXX")
CUTOVER=0

rollback_app() {
    log "ROLLBACK: recuperando $OLD_TAG"

    [[ "$(image_id "$OLD_IMAGE")" == "$OLD_ID" ]] || return 1

    compose "$OLD_TAG" up \
        -d --no-build --no-deps --pull never \
        --wait --wait-timeout 180 web || return 1

    [[ "$(active_image_id)" == "$OLD_ID" ]] || return 1
    verify_services || return 1

    persist_tag "$OLD_TAG" || return 1

    for file in current.sha previous.sha current.image-id previous.image-id last-backup; do
        if [[ -f "$BUILD_DIR/state-before/$file" ]]; then
            local value
            value=$(cat "$BUILD_DIR/state-before/$file") || return 1
            write_state "$file" "$value" || return 1
        else
            rm -f "$STATE/$file" || return 1
        fi
    done

    sync -f "$STATE" || return 1
    rm -f "$STATE/pending-release" || return 1
    sync -f "$STATE" || return 1

    log "ROLLBACK OK: $OLD_TAG"
}

finish() {
    local rc=$?

    trap - EXIT

    if (( rc != 0 && CUTOVER == 1 )) &&
       [[ -e "$STATE/pending-release" ]]; then
        if ! rollback_app; then
            log "ALERTA CRITICA: rollback no confirmado"
            log "Revisar pending-release antes de continuar"
        fi
    fi

    if [[ -e "$STATE/pending-release" ]]; then
        log "Evidencias conservadas: $BUILD_DIR"
    else
        rm -rf -- "$BUILD_DIR" || true
    fi

    exit "$rc"
}

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$BUILD_DIR/source" "$BUILD_DIR/state-before"

# El Compose es identico entre el commit activo y el destino:
# la lista PROTECTED_PATHS lo exige antes de llegar aqui.
# No leer el checkout mutable para ejecutar Compose como root.
COMPOSE_FILE="$BUILD_DIR/compose.vps-app.yaml"
git_user show "$OLD_SHA:compose.vps-app.yaml" > "$COMPOSE_FILE"

compose "$TARGET_TAG" config --quiet

if [[ "$MODE" == "--check" ]]; then
    log "PRECHECK OK: $OLD_TAG -> $TARGET_TAG"
    log "Sin cambios en contenedores ni base de datos"
    exit 0
fi

# Mantener una ruta Compose estable para las etiquetas del contenedor.
# La copia ya fue validada y permanece bajo propiedad de root.
cp -- "$COMPOSE_FILE" "$BUILD_DIR/compose.install"
mv -T -- "$BUILD_DIR/compose.install" "$STATE/compose.vps-app.yaml"
COMPOSE_FILE="$STATE/compose.vps-app.yaml"
sync -f "$STATE"

for file in current.sha previous.sha current.image-id previous.image-id last-backup; do
    if [[ -f "$STATE/$file" ]]; then
        cp -p "$STATE/$file" "$BUILD_DIR/state-before/$file"
    fi
done

if [[ "$MODE" == "--rollback" ]]; then
    write_state hold-auto "$OLD_SHA"
    log "Rollback manual: CD automatico pausado"
else
    # Si la construccion o el despliegue fallan,
    # el timer no insistira con este mismo commit.
    write_state failed.sha "$TARGET_SHA"

    log "Construyendo sj-web:$TARGET_TAG"

    git_user archive --format=tar "$TARGET_SHA" \
        | tar --no-same-owner --no-same-permissions -xf - -C "$BUILD_DIR/source"

    docker build \
        --progress=plain \
        -t "sj-web:$TARGET_TAG" \
        "$BUILD_DIR/source"

fi

TARGET_ID=$(image_id "sj-web:$TARGET_TAG")
[[ "$TARGET_ID" =~ ^sha256:[a-f0-9]{64}$ ]] \
    || fail "ID de imagen destino invalido"

# Generar un respaldo nuevo ANTES de tomar el bloqueo DB.
# El servicio de respaldo utiliza ese mismo bloqueo.
BEFORE=$(latest_backup)

log "Generando respaldo previo al despliegue"

systemctl start sj-db-backup.service

[[ "$(systemctl show sj-db-backup.service \
    -p Result --value)" == "success" ]] \
    || fail "Respaldo previo fallido"

AFTER=$(latest_backup)

[[ -n "$AFTER" && "$AFTER" != "$BEFORE" ]] \
    || fail "No se encontro un nuevo respaldo"

[[ "$AFTER" =~ ^sj-daily-[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]{8}$ ]] \
    || fail "Nombre de respaldo inesperado"

runuser -u "$DEPLOY_USER" -- bash -c '
    set -euo pipefail
    cd -- "$1"
    sha256sum -c -- "$2"
' _ "$BACKUPS/daily/$AFTER" "$AFTER.dump.sha256"

# Impedir operaciones DB concurrentes durante el cambio.
exec 7<"$DB_LOCK"
flock -w 120 7 || fail "Operacion PostgreSQL activa"

# En rollback se conserva el checkout de main.
if [[ "$MODE" != "--rollback" ]]; then
    git_user merge --ff-only "$TARGET_SHA"

    [[ "$(git_user rev-parse HEAD)" == "$TARGET_SHA" ]] \
        || fail "El checkout no coincide con el commit aprobado"

    [[ -z "$(git_user status --porcelain)" ]] \
        || fail "Checkout no limpio"
fi

compose "$TARGET_TAG" config --quiet

# Registrar el estado antes de reemplazar el contenedor.
[[ "$(active_image_id)" == "$OLD_ID" ]] \
    || fail "La imagen operativa cambio durante la preparacion"
[[ "$(image_id "$OLD_IMAGE")" == "$OLD_ID" ]] \
    || fail "La etiqueta de rollback cambio"
[[ "$(image_id "sj-web:$TARGET_TAG")" == "$TARGET_ID" ]] \
    || fail "La etiqueta destino cambio"

write_state pending-release \
    "previous=$OLD_SHA" \
    "target=$TARGET_SHA" \
    "previous_image_id=$OLD_ID" \
    "target_image_id=$TARGET_ID" \
    "backup=$AFTER" \
    "recovery_dir=$BUILD_DIR"

CUTOVER=1

log "Actualizando exclusivamente sj-web"

compose "$TARGET_TAG" up \
    -d --no-build --no-deps --pull never \
    --wait --wait-timeout 180 web

[[ "$(active_image)" == "sj-web:$TARGET_TAG" ]] \
    || fail "Etiqueta activa inesperada"
[[ "$(active_image_id)" == "$TARGET_ID" ]] \
    || fail "ID de imagen activa inesperado"

verify_services || fail "Validacion posterior fallida"

# Persistir la etiqueta y el estado.
# Mantener pending-release hasta completar estas operaciones.
persist_tag "$TARGET_TAG"

write_state previous.sha "$OLD_SHA"
write_state previous.image-id "$OLD_ID"
write_state current.sha "$TARGET_SHA"
write_state current.image-id "$TARGET_ID"
write_state last-backup "$AFTER"

# Eliminar el marcador es el punto de confirmacion.
rm -f "$STATE/pending-release"
CUTOVER=0
sync -f "$STATE"

if [[ "$MODE" != "--rollback" ]]; then
    rm -f "$STATE/failed.sha" "$STATE/hold-auto"
else
    log "CD automatico permanece pausado"
fi

log "DEPLOY EXITOSO: $OLD_TAG -> $TARGET_TAG"
log "Respaldo PostgreSQL: $AFTER"
log "Tunupa Data permanece operativo"
