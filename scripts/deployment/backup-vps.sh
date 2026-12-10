#!/usr/bin/env bash

# SJ Abogados - Respaldo PostgreSQL VPS
# No modifica la base de datos operativa.

set -Eeuo pipefail
umask 077

readonly CONTAINER="sj-db"
readonly DB_NAME="sj_abogados"
readonly DB_USER="sj_abogados_admin"

readonly BASE_DIR="/opt/tunupadata/backups/sj-abogados/database"
readonly BACKUP_DIR="${BASE_DIR}/daily"
readonly LOCK_FILE="${BASE_DIR}/.sj-operation.lock"

log() {
    printf '[%s] %s\n' \
        "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
    log "ERROR: $*" >&2
    exit 1
}

for cmd in docker flock mktemp sha256sum mv date sync; do
    command -v "$cmd" >/dev/null 2>&1 \
        || fail "Comando no disponible: $cmd"
done

mkdir -p "$BACKUP_DIR"

# Evitar operaciones concurrentes sobre SJ.
exec 9>"$LOCK_FILE"

flock -w 120 9 \
    || fail "Otra operacion SJ se encuentra activa"

# Verificar PostgreSQL.
HEALTH=$(docker inspect "$CONTAINER" \
    --format '{{.State.Health.Status}}')

[[ "$HEALTH" == "healthy" ]] \
    || fail "PostgreSQL no se encuentra healthy"

docker exec "$CONTAINER" \
    pg_isready -U "$DB_USER" -d "$DB_NAME" \
    >/dev/null

# Crear respaldo temporal en el mismo filesystem.
STAMP=$(date -u '+%Y%m%dT%H%M%SZ')

TEMP=$(mktemp -d "${BACKUP_DIR}/.sj-backup-XXXXXXXX")

SUFFIX="${TEMP##*-}"

NAME="sj-daily-${STAMP}-${SUFFIX}"

DEST="${BACKUP_DIR}/${NAME}"

DUMP="${NAME}.dump"

cleanup() {
    if [[ -n "${TEMP:-}" && -d "$TEMP" ]]; then
        rm -rf -- "$TEMP"
    fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

log "Iniciando respaldo de ${DB_NAME}"

# Generar dump sin exponer credenciales.
docker exec "$CONTAINER" pg_dump \
    --no-password \
    -U "$DB_USER" \
    -d "$DB_NAME" \
    --format=custom \
    --compress=6 \
    > "${TEMP}/${DUMP}"

[[ -s "${TEMP}/${DUMP}" ]] \
    || fail "El archivo de respaldo esta vacio"

# Comprobar que el catalogo del dump sea legible.
docker exec -i "$CONTAINER" \
    pg_restore --list \
    < "${TEMP}/${DUMP}" \
    > /dev/null

# Generar y verificar checksum portable.
(
    cd "$TEMP"

    sha256sum "$DUMP" > "${DUMP}.sha256"

    sha256sum -c "${DUMP}.sha256"
)

# Publicar el respaldo solamente cuando este completo.
[[ ! -e "$DEST" ]] \
    || fail "El directorio de destino ya existe"

# Persistir el respaldo antes de publicarlo.
sync -f "$TEMP"

mv -T -- "$TEMP" "$DEST"

# Confirmar persistencia del directorio publicado.
sync -f "$BACKUP_DIR"

log "OK: Respaldo generado y verificado"

log "Ubicacion: ${DEST}"

ls -lh "$DEST"
