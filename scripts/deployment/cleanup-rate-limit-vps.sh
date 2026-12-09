
#!/usr/bin/env bash

# SJ Abogados - Limpieza de contadores de autenticacion.
# Ejecuta exclusivamente la consulta SQL validada.

set -Eeuo pipefail
umask 077

readonly CONTAINER="sj-db"
readonly DB_NAME="sj_abogados"
readonly DB_USER="sj_abogados_user"

readonly LOCK_FILE="/opt/tunupadata/backups/sj-abogados/database/.sj-operation.lock"

readonly SQL_FILE="/usr/local/share/sj-abogados/cleanup-login-rate-limit.sql"

log() {
    printf '[%s] %s\n' \
        "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
    log "ERROR: $*" >&2
    exit 1
}

for cmd in docker flock date; do
    command -v "$cmd" >/dev/null 2>&1 \
        || fail "Comando no disponible: $cmd"
done

[[ -f "$SQL_FILE" && -s "$SQL_FILE" && -r "$SQL_FILE" ]] \
    || fail "Archivo SQL no disponible"

[[ -f "$LOCK_FILE" && ! -L "$LOCK_FILE" ]] \
    || fail "Bloqueo de operaciones no disponible"

# Compartir bloqueo con respaldo y despliegue.
exec 9>>"$LOCK_FILE"

flock -n -E 75 9 || {
    rc=$?

    if [[ "$rc" -eq 75 ]]; then
        log "OMITIDO: Otra operacion SJ se encuentra activa"
        exit 0
    fi

    fail "No se pudo adquirir el bloqueo"
}

HEALTH=$(docker inspect "$CONTAINER" \
    --format '{{.State.Health.Status}}')

[[ "$HEALTH" == "healthy" ]] \
    || fail "PostgreSQL no se encuentra healthy"

# Usar el rol del aplicativo, no el administrador.
PSQL=(
    docker exec -i
    -e "PGOPTIONS=-c statement_timeout=30000 -c lock_timeout=5000 -c search_path=pg_catalog,public"
    "$CONTAINER"
    psql
    --no-psqlrc
    --no-password
    --quiet
    --no-align
    --tuples-only
    --set=ON_ERROR_STOP=1
    --username="$DB_USER"
    --dbname="$DB_NAME"
)

IDENTITY=$("${PSQL[@]}" \
    --command="SELECT current_database() || ':' || current_user;")

[[ "$IDENTITY" == "${DB_NAME}:${DB_USER}" ]] \
    || fail "Identidad PostgreSQL incorrecta"

log "Iniciando limpieza de contadores expirados"

DELETED=$("${PSQL[@]}" < "$SQL_FILE")

[[ "$DELETED" =~ ^[0-9]+$ ]] \
    || fail "Resultado SQL inesperado"

[[ "$DELETED" -le 10000 ]] \
    || fail "Cantidad eliminada superior al limite esperado"

log "OK: Registros eliminados=${DELETED}"
