#!/usr/bin/env bash

# SJ Abogados - Despliegue versionado desde main.
# Despliegue supervisado o automatico, sin migraciones automaticas.

set -Eeuo pipefail
umask 077

readonly REPO="/opt/tunupadata/app/sj-abogados"
readonly DEPLOY_USER="tunupaadmin"

readonly ENV_FILE="/opt/tunupadata/config/sj-abogados/.env.vps"

readonly CI_GATE="/usr/local/libexec/sj-check-github-ci"

readonly SUPERVISED_POLICY="/usr/local/libexec/sj-check-supervised-release"

readonly SUPERVISED_COMPOSE="/usr/local/libexec/sj-check-supervised-compose"

readonly SUPERVISED_PREPARATION="/usr/local/libexec/sj-prepare-supervised-state"


readonly SUPERVISED_DB="/usr/local/libexec/sj-run-supervised-db"

readonly SUPERVISED_STATE="/usr/local/libexec/sj-supervised-release-state"

readonly SUPERVISED_PROXY="/usr/local/libexec/sj-check-supervised-proxy"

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

SUPERVISED_SHA=""

is_supervised_mode() {
    [[ "$MODE" == "--supervised-check" ||
       "$MODE" == "--supervised" ]]
}

case "$MODE" in

    --supervised-check|--supervised|--supervised-recover)
        [[ "$#" == 2 ]] \
            || fail "Se requiere $MODE SHA_COMPLETO"

        SUPERVISED_SHA="$2"

        [[ "$SUPERVISED_SHA" =~ ^[a-f0-9]{40}$ ]] \
            || fail "SHA supervisado invalido"
        ;;

    --status|--check|--deploy|--auto|--rollback)
        (( $# <= 1 )) \
            || fail "Argumentos adicionales no autorizados"
        ;;

    *)
        fail "Modalidad de despliegue no autorizada"
        ;;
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



run_supervised_db() {
    local operation="$1"

    case "$operation" in
        check|apply|permissions) ;;
        *) return 1 ;;
    esac

    [[ -f "$SUPERVISED_DB" &&
       ! -L "$SUPERVISED_DB" ]] || return 1

    [[ "$(stat -c '%a:%u:%g' "$SUPERVISED_DB")" \
        == "755:0:0" ]] || return 1

    python3 -I "$SUPERVISED_DB" \
        --mode "$operation" \
        --db-container-id "$DB_CONTAINER_ID" \
        --old-image-id "$OLD_ID" \
        --target-image-id "$TARGET_ID"
}


supervised_state() {

    [[ -f "$SUPERVISED_STATE" &&
       ! -L "$SUPERVISED_STATE" ]] || return 1

    [[ "$(stat -c '%a:%u:%g' "$SUPERVISED_STATE")" \
        == "755:0:0" ]] || return 1

    python3 -I "$SUPERVISED_STATE" \
        --state-dir "$STATE" "$@"
}

verify_supervised_inputs() {

    [[ ! -e "$STATE/pending-release" &&
       ! -L "$STATE/pending-release" ]] || return 1

    [[ "${AFTER:-}" =~ ^sj-daily-[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]{8}$ ]] \
        || return 1

    [[ -n "${BEFORE+x}" &&
       "$AFTER" != "$BEFORE" ]] || return 1

    [[ "$DB_CONTAINER_ID" =~ ^[a-f0-9]{64}$ ]] \
        || return 1

    [[ "$(docker inspect sj-db --format '{{.Id}}')" \
        == "$DB_CONTAINER_ID" ]] || return 1

    [[ "$(active_image_id)" == "$OLD_ID" ]] \
        || return 1

    [[ "$(image_id "$OLD_IMAGE")" == "$OLD_ID" ]] \
        || return 1

    [[ "$(image_id "sj-web:$TARGET_TAG")" \
        == "$TARGET_ID" ]] || return 1

    [[ "$(git_user rev-parse HEAD)" == "$OLD_SHA" ]] \
        || return 1

    [[ "$(git_user rev-parse refs/remotes/origin/main)" \
        == "$TARGET_SHA" ]] || return 1

    cmp -s \
        "$BUILD_DIR/compose.old.yaml" \
        "$STATE/compose.vps-app.yaml" || return 1

    (
        cd "$BUILD_DIR" || exit 1
        sha256sum --check --strict --quiet SHA256SUMS
    ) || return 1

    runuser -u "$DEPLOY_USER" -- bash -c '
        set -euo pipefail
        cd -- "$1"
        sha256sum --check --strict --quiet -- "$2"
    ' _ "$BACKUPS/daily/$AFTER" "$AFTER.dump.sha256" \
        || return 1

    # Persistir los archivos de recuperacion antes
    # de crear el registro pending-release.
    sync -f "$BUILD_DIR" || return 1

    log "OK: Imagenes y respaldo verificados"
    log "OK: Archivos de recuperacion persistidos"
}

# BEGIN SUPERVISED MIGRATION PHASE

run_supervised_migration_phase() {

    # Precondicion: el orquestador debe mantener
    # los bloqueos SJ, compartido y PostgreSQL.

    verify_supervised_inputs || return 1

    run_supervised_db check || return 1

    supervised_state init \
        --previous "$OLD_SHA" \
        --target "$TARGET_SHA" \
        --previous-image-id "$OLD_ID" \
        --target-image-id "$TARGET_ID" \
        --db-container-id "$DB_CONTAINER_ID" \
        --backup "$AFTER" \
        --recovery-dir "$BUILD_DIR" \
        > /dev/null || return 1

    log "FASE: PREPARED"

    supervised_state advance \
        --from-phase PREPARED \
        --to-phase MIGRATION_STARTED \
        > /dev/null || return 1

    log "FASE: MIGRATION_STARTED"

    run_supervised_db apply || return 1

    run_supervised_db permissions || return 1

    supervised_state advance \
        --from-phase MIGRATION_STARTED \
        --to-phase MIGRATION_VERIFIED \
        > /dev/null || return 1

    log "FASE: MIGRATION_VERIFIED"

    log "SUPERVISED MIGRATION: PASS"
}

# END SUPERVISED MIGRATION PHASE


supervised_phase() {

    supervised_state status |
        python3 -I -c '
import json
import sys

data = json.load(sys.stdin)

fields = (
    "previous",
    "target",
    "previous_image_id",
    "target_image_id",
    "db_container_id",
    "backup",
    "recovery_dir",
)

if any(
    data.get(field) != value
    for field, value in zip(fields, sys.argv[1:])
):
    raise SystemExit(1)

print(data["phase"])
' "$OLD_SHA" "$TARGET_SHA" \
    "$OLD_ID" "$TARGET_ID" \
    "$DB_CONTAINER_ID" "$AFTER" "$BUILD_DIR"
}

verify_supervised_release_files() {

    local file lingering

    (
        cd "$BUILD_DIR" || exit 1
        sha256sum --check --strict --quiet SHA256SUMS
    ) || return 1

    [[ "$(image_id "$OLD_IMAGE")" == "$OLD_ID" ]] \
        || return 1

    [[ "$(image_id "sj-web:$TARGET_TAG")" \
        == "$TARGET_ID" ]] || return 1

    [[ "$(docker inspect sj-db --format '{{.Id}}')" \
        == "$DB_CONTAINER_ID" ]] || return 1

    [[ "$(health sj-db)" == "healthy" ]] \
        || return 1

    [[ "$(git_user rev-parse HEAD)" == "$OLD_SHA" ]] \
        || return 1

    [[ "$(configured_tag)" == "$OLD_TAG" ]] \
        || return 1

    for file in current.sha previous.sha \
        current.image-id previous.image-id last-backup
    do

        cmp -s \
            "$BUILD_DIR/state-before/$file" \
            "$STATE/$file" || return 1

    done

    lingering=$(docker ps -aq \
        --filter \
        "label=sj-abogados.purpose=supervised-db") \
        || return 1

    [[ -z "$lingering" ]] || return 1
}

install_supervised_compose() {

    local version="$1"
    local temporary source

    case "$version" in
        old|new) ;;
        *) return 1 ;;
    esac

    source="$BUILD_DIR/compose.$version.yaml"

    [[ -f "$source" && ! -L "$source" ]] \
        || return 1

    [[ "$(stat -c '%a:%u:%g' "$source")" \
        == "600:0:0" ]] || return 1

    temporary=$(mktemp "$BUILD_DIR/.compose-XXXXXXXX") \
        || return 1

    install -o root -g root -m 600 \
        "$source" "$temporary" || return 1

    sync -f "$temporary" || return 1

    mv -T -- "$temporary" \
        "$STATE/compose.vps-app.yaml" || return 1

    sync -f "$STATE" || return 1

    COMPOSE_FILE="$STATE/compose.vps-app.yaml"

    cmp -s "$source" "$COMPOSE_FILE" || return 1

    log "OK: Compose $version instalado"
}

switch_supervised_web() {

    local tag="$1"
    local expected_id="$2"

    [[ "$(image_id "sj-web:$tag")" \
        == "$expected_id" ]] || return 1

    compose "$tag" config --quiet || return 1

    compose "$tag" up \
        -d --no-build --no-deps --pull never \
        --wait --wait-timeout 180 web || return 1

    [[ "$(active_image)" == "sj-web:$tag" ]] \
        || return 1

    [[ "$(active_image_id)" == "$expected_id" ]] \
        || return 1

    [[ "$(docker inspect sj-db --format '{{.Id}}')" \
        == "$DB_CONTAINER_ID" ]] || return 1

    verify_services || return 1
}

verify_rate_limit_ready() {

    docker exec sj-web node -e '
        const { PrismaClient } = require("@prisma/client");

        async function main() {
            if (!/^[a-fA-F0-9]{64}$/.test(
                process.env.LOGIN_RATE_LIMIT_SECRET || ""
            )) {
                throw new Error("Invalid configuration");
            }

            const prisma = new PrismaClient();

            try {
                await prisma.loginRateLimit.findFirst({
                    select: { key: true }
                });
            } finally {
                await prisma.$disconnect();
            }
        }

        main().catch(() => {
            process.exitCode = 1;
        });
    ' >/dev/null 2>&1 || return 1

    log "OK: Rate limiter disponible en Prisma"
}

# BEGIN SUPERVISED CUTOVER PHASE

run_supervised_cutover() {

    [[ "$(supervised_phase)" == "MIGRATION_VERIFIED" ]] \
        || return 1

    verify_supervised_release_files || return 1

    [[ "$(active_image_id)" == "$OLD_ID" ]] \
        || return 1

    cmp -s \
        "$BUILD_DIR/compose.old.yaml" \
        "$STATE/compose.vps-app.yaml" || return 1

    supervised_state advance \
        --from-phase MIGRATION_VERIFIED \
        --to-phase CUTOVER_STARTED \
        > /dev/null || return 1

    log "FASE: CUTOVER_STARTED"

    install_supervised_compose new || return 1

    switch_supervised_web \
        "$TARGET_TAG" "$TARGET_ID" || return 1

    verify_rate_limit_ready || return 1

    supervised_state advance \
        --from-phase CUTOVER_STARTED \
        --to-phase WEB_VERIFIED \
        > /dev/null || return 1

    log "FASE: WEB_VERIFIED"

    log "SUPERVISED CUTOVER: PASS"
}

# END SUPERVISED CUTOVER PHASE

# BEGIN SUPERVISED ROLLBACK PHASE

rollback_supervised_app() {

    local phase

    phase=$(supervised_phase) || return 1

    case "$phase" in
        CUTOVER_STARTED|WEB_VERIFIED|ROLLBACK_STARTED) ;;
        *) return 1 ;;
    esac

    verify_supervised_release_files || return 1

    if [[ "$phase" != "ROLLBACK_STARTED" ]]; then

        supervised_state advance \
            --from-phase "$phase" \
            --to-phase ROLLBACK_STARTED \
            > /dev/null || return 1

    fi

    log "FASE: ROLLBACK_STARTED"

    write_state hold-auto "$TARGET_SHA" || return 1

    install_supervised_compose old || return 1

    switch_supervised_web \
        "$OLD_TAG" "$OLD_ID" || return 1

    verify_supervised_release_files || return 1

    supervised_state advance \
        --from-phase ROLLBACK_STARTED \
        --to-phase ROLLBACK_VERIFIED \
        > /dev/null || return 1

    log "FASE: ROLLBACK_VERIFIED"

    log "SUPERVISED ROLLBACK: PASS"
    log "PostgreSQL conserva la migracion aplicada"
    log "pending-release conservado para reconciliacion"
}

# END SUPERVISED ROLLBACK PHASE


# BEGIN SUPERVISED COMMIT VALUE POLICY

supervised_commit_value() {

    local phase="$1"
    local actual="$2"
    local previous="$3"
    local target="$4"

    case "$phase" in

        WEB_VERIFIED)
            [[ "$actual" == "$previous" ]]
            ;;

        COMMIT_STARTED)
            [[ "$actual" == "$previous" ||
               "$actual" == "$target" ]]
            ;;

        COMMIT_VERIFIED)
            [[ "$actual" == "$target" ]]
            ;;

        *)
            return 1
            ;;

    esac
}

# END SUPERVISED COMMIT VALUE POLICY

verify_supervised_commit_context() {

    local phase="$1"
    local head_sha tag status file
    local actual previous target lingering

    (
        cd "$BUILD_DIR" || exit 1
        sha256sum --check --strict --quiet SHA256SUMS
    ) || return 1

    [[ "$(image_id "$OLD_IMAGE")" == "$OLD_ID" ]] \
        || return 1

    [[ "$(image_id "sj-web:$TARGET_TAG")" \
        == "$TARGET_ID" ]] || return 1

    [[ "$(active_image)" == "sj-web:$TARGET_TAG" ]] \
        || return 1

    [[ "$(active_image_id)" == "$TARGET_ID" ]] \
        || return 1

    [[ "$(docker inspect sj-db --format '{{.Id}}')" \
        == "$DB_CONTAINER_ID" ]] || return 1

    [[ "$(health sj-db)" == "healthy" ]] \
        || return 1

    cmp -s \
        "$BUILD_DIR/compose.new.yaml" \
        "$STATE/compose.vps-app.yaml" || return 1

    [[ "$(git_user branch --show-current)" == "main" ]] \
        || return 1

    status=$(git_user status --porcelain) || return 1

    [[ -z "$status" ]] || return 1

    git_user merge-base \
        --is-ancestor "$OLD_SHA" "$TARGET_SHA" \
        || return 1

    head_sha=$(git_user rev-parse HEAD) || return 1

    supervised_commit_value \
        "$phase" "$head_sha" "$OLD_SHA" "$TARGET_SHA" \
        || return 1

    tag=$(configured_tag) || return 1

    supervised_commit_value \
        "$phase" "$tag" "$OLD_TAG" "$TARGET_TAG" \
        || return 1

    for file in current.sha previous.sha \
        current.image-id previous.image-id last-backup
    do

        [[ -f "$STATE/$file" &&
           ! -L "$STATE/$file" ]] || return 1

        [[ "$(stat -c '%a:%u:%g' "$STATE/$file")" \
            == "600:0:0" ]] || return 1

        actual=$(cat "$STATE/$file") || return 1

        previous=$(cat "$BUILD_DIR/state-before/$file") \
            || return 1

        case "$file" in
            current.sha)
                target="$TARGET_SHA"
                ;;
            previous.sha)
                target="$OLD_SHA"
                ;;
            current.image-id)
                target="$TARGET_ID"
                ;;
            previous.image-id)
                target="$OLD_ID"
                ;;
            last-backup)
                target="$AFTER"
                ;;
            *)
                return 1
                ;;
        esac

        supervised_commit_value \
            "$phase" "$actual" "$previous" "$target" \
            || return 1

    done

    if [[ "$phase" != "WEB_VERIFIED" ]]; then

        [[ -f "$STATE/hold-auto" &&
           ! -L "$STATE/hold-auto" ]] || return 1

        [[ "$(cat "$STATE/hold-auto")" == "$TARGET_SHA" ]] \
            || return 1

    fi

    lingering=$(docker ps -aq \
        --filter \
        "label=sj-abogados.purpose=supervised-db") \
        || return 1

    [[ -z "$lingering" ]] || return 1

    verify_services || return 1

    verify_rate_limit_ready || return 1

    log "OK: Coherencia productiva verificada"
}

finalize_supervised_commit() {

    [[ "$(supervised_phase)" == "COMMIT_VERIFIED" ]] \
        || return 1

    rm -f -- "$STATE/failed.sha" || return 1

    sync -f "$STATE" || return 1

    # Archivar el ultimo despliegue supervisado exitoso.
    # Mantener el CD pausado mediante hold-auto.

    mv -T -- \
        "$STATE/pending-release" \
        "$STATE/last-supervised-release.json" \
        || return 1

    sync -f "$STATE" || return 1

    log "OK: Registro de despliegue archivado"
}

# BEGIN SUPERVISED COMMIT PHASE

commit_supervised_release() {

    local phase

    phase=$(supervised_phase) || return 1

    case "$phase" in

        WEB_VERIFIED|COMMIT_STARTED|COMMIT_VERIFIED)
            ;;

        *)
            return 1
            ;;

    esac

    verify_supervised_commit_context "$phase" \
        || return 1

    if [[ "$phase" == "WEB_VERIFIED" ]]; then

        write_state hold-auto "$TARGET_SHA" \
            || return 1

        supervised_state advance \
            --from-phase WEB_VERIFIED \
            --to-phase COMMIT_STARTED \
            > /dev/null || return 1

        phase="COMMIT_STARTED"

        log "FASE: COMMIT_STARTED"

    fi

    if [[ "$phase" == "COMMIT_STARTED" ]]; then

        git_user merge --ff-only "$TARGET_SHA" \
            || return 1

        [[ "$(git_user rev-parse HEAD)" == "$TARGET_SHA" ]] \
            || return 1

        persist_tag "$TARGET_TAG" || return 1

        write_state previous.sha "$OLD_SHA" || return 1

        write_state previous.image-id "$OLD_ID" || return 1

        write_state current.sha "$TARGET_SHA" || return 1

        write_state current.image-id "$TARGET_ID" || return 1

        write_state last-backup "$AFTER" || return 1

        verify_supervised_commit_context COMMIT_VERIFIED \
            || return 1

        supervised_state advance \
            --from-phase COMMIT_STARTED \
            --to-phase COMMIT_VERIFIED \
            > /dev/null || return 1

        log "FASE: COMMIT_VERIFIED"

    fi

    finalize_supervised_commit || return 1

    log "SUPERVISED COMMIT: PASS"
    log "CD automatico permanece pausado"
}

# END SUPERVISED COMMIT PHASE


verify_supervised_proxy() {

    [[ -f "$SUPERVISED_PROXY" &&
       ! -L "$SUPERVISED_PROXY" &&
       -x "$SUPERVISED_PROXY" ]] || return 1

    [[ "$(stat -c '%a:%u:%g' "$SUPERVISED_PROXY")" \
        == "755:0:0" ]] || return 1

    python3 -I "$SUPERVISED_PROXY"
}

# BEGIN SUPERVISED DEPLOY FLOW

run_supervised_release() {

    verify_supervised_proxy || return 1

    run_supervised_migration_phase || return 1

    run_supervised_cutover || return 1

    verify_supervised_proxy || return 1

    commit_supervised_release || return 1

    log "SUPERVISED DEPLOY: PASS"
    log "CD automatico permanece pausado"
}

# END SUPERVISED DEPLOY FLOW


# BEGIN SUPERVISED RECOVERY METADATA

load_supervised_recovery() {

    local metadata
    local -a fields

    metadata=$(
        supervised_state status |
            python3 -I -c '
import json
import sys

data = json.load(sys.stdin)

if data["mode"] != "supervised":
    raise SystemExit(1)

if data["target"] != sys.argv[1]:
    raise SystemExit(1)

fields = (
    "previous",
    "target",
    "previous_image_id",
    "target_image_id",
    "db_container_id",
    "backup",
    "recovery_dir",
)

for field in fields:
    value = data[field]

    if not isinstance(value, str):
        raise SystemExit(1)

    if not value or "\n" in value or "\r" in value:
        raise SystemExit(1)

    print(value)
' "$SUPERVISED_SHA"
    ) || return 1

    mapfile -t fields <<< "$metadata"

    [[ "${#fields[@]}" == 7 ]] || return 1

    OLD_SHA="${fields[0]}"
    TARGET_SHA="${fields[1]}"
    OLD_ID="${fields[2]}"
    TARGET_ID="${fields[3]}"
    DB_CONTAINER_ID="${fields[4]}"
    AFTER="${fields[5]}"
    BUILD_DIR="${fields[6]}"

    OLD_TAG="${OLD_SHA:0:12}"
    TARGET_TAG="${TARGET_SHA:0:12}"
    OLD_IMAGE="sj-web:$OLD_TAG"

    COMPOSE_FILE="$STATE/compose.vps-app.yaml"

    [[ "$TARGET_SHA" == "$SUPERVISED_SHA" ]] \
        || return 1
}

# END SUPERVISED RECOVERY METADATA

verify_recovery_artifacts() {

    [[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] \
        || return 1

    [[ "$(stat -c '%a' "$ENV_FILE")" == "600" ]] \
        || return 1

    [[ "$(git_user branch --show-current)" == "main" ]] \
        || return 1

    git_user cat-file -e "${OLD_SHA}^{commit}" \
        || return 1

    git_user cat-file -e "${TARGET_SHA}^{commit}" \
        || return 1

    git_user merge-base \
        --is-ancestor "$OLD_SHA" "$TARGET_SHA" \
        || return 1

    (
        cd "$BUILD_DIR" || exit 1

        sha256sum --check --strict --quiet SHA256SUMS
    ) || return 1

    git_user show "$OLD_SHA:compose.vps-app.yaml" |
        cmp -s - "$BUILD_DIR/compose.old.yaml" \
        || return 1

    git_user show "$TARGET_SHA:compose.vps-app.yaml" |
        cmp -s - "$BUILD_DIR/compose.new.yaml" \
        || return 1

    [[ "$(cat "$BUILD_DIR/db.container-id")" \
        == "$DB_CONTAINER_ID" ]] || return 1

    [[ "$(docker inspect sj-db --format '{{.Id}}')" \
        == "$DB_CONTAINER_ID" ]] || return 1

    [[ "$(image_id "$OLD_IMAGE")" == "$OLD_ID" ]] \
        || return 1

    [[ "$(image_id "sj-web:$TARGET_TAG")" \
        == "$TARGET_ID" ]] || return 1

    runuser -u "$DEPLOY_USER" -- bash -c '
        set -euo pipefail
        cd -- "$1"
        sha256sum --check --strict --quiet -- "$2"
    ' _ "$BACKUPS/daily/$AFTER" "$AFTER.dump.sha256" \
        || return 1

    log "OK: Evidencias de recuperacion verificadas"
}

# BEGIN SUPERVISED RECOVERY FLOW

run_supervised_recovery_phase() {

    local phase

    phase=$(supervised_phase) || return 1

    case "$phase" in

        WEB_VERIFIED|COMMIT_STARTED|COMMIT_VERIFIED)

            verify_supervised_proxy || return 1

            commit_supervised_release || return 1

            log "SUPERVISED RECOVERY COMMIT: PASS"
            ;;

        CUTOVER_STARTED|ROLLBACK_STARTED)

            rollback_supervised_app || return 1

            log "SUPERVISED RECOVERY ROLLBACK: PASS"
            log "pending-release permanece activo"
            ;;

        *)

            log "Fase requiere revision manual: $phase"
            return 1
            ;;

    esac

    log "CD automatico permanece pausado"
}

# END SUPERVISED RECOVERY FLOW

recover_supervised_release() {

    # El bloqueo SJ ya debe estar adquirido.

    [[ "$(systemctl is-active sj-deploy.timer)" == "inactive" ]] \
        || return 1

    [[ "$(systemctl is-enabled sj-deploy.timer)" == "disabled" ]] \
        || return 1

    local service_state endpoint

    service_state=$(systemctl show sj-deploy.service \
        -p ActiveState --value) || return 1

    [[ "$service_state" == "inactive" ||
       "$service_state" == "failed" ]] || return 1

    [[ -z "${DOCKER_HOST:-}" &&
       -z "${DOCKER_CONTEXT:-}" ]] || return 1

    [[ "$(docker context show)" == "default" ]] \
        || return 1

    endpoint=$(docker context inspect default \
        --format '{{.Endpoints.docker.Host}}') \
        || return 1

    [[ "$endpoint" == unix://* ]] || return 1

    [[ -f "$STATE/pending-release" &&
       ! -L "$STATE/pending-release" ]] || return 1

    # Respetar el orden de bloqueos existente.

    exec 8>>"$SHARED_LOCK" || return 1

    flock -n 8 || return 1

    [[ -f "$DB_LOCK" && ! -L "$DB_LOCK" ]] \
        || return 1

    exec 7<"$DB_LOCK" || return 1

    flock -w 120 7 || return 1

    load_supervised_recovery || return 1

    verify_recovery_artifacts || return 1

    run_supervised_recovery_phase || return 1

    log "Evidencias conservadas: $BUILD_DIR"
}

build_target_image() {
    log "Construyendo sj-web:$TARGET_TAG"

    git_user archive --format=tar "$TARGET_SHA" \
        | tar --no-same-owner --no-same-permissions -xf - -C "$BUILD_DIR/source"

    docker build \
        --progress=plain \
        -t "sj-web:$TARGET_TAG" \
        "$BUILD_DIR/source"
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

    directory_fd = os.open(
        path.parent,
        os.O_RDONLY | os.O_DIRECTORY,
    )

    try:
        os.fsync(directory_fd)
    finally:
        os.close(directory_fd)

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

if [[ "$MODE" == "--supervised-recover" ]]; then

    recover_supervised_release \
        || fail "Recuperacion supervisada no confirmada"

    exit 0

fi

# Si existe una operacion interrumpida, detenerse.
[[ ! -e "$STATE/pending-release" &&
   ! -L "$STATE/pending-release" ]] \
    || fail "Existe un despliegue pendiente de revision"

if [[ "$MODE" == "--auto" && -f "$STATE/hold-auto" ]]; then
    log "SKIP: CD pausado por rollback manual"
    exit 0
fi

# Preflight.

if is_supervised_mode; then

    [[ "$(systemctl is-active sj-deploy.timer)" == "inactive" ]] \
        || fail "El timer CD debe estar inactivo"

    [[ "$(systemctl is-enabled sj-deploy.timer)" == "disabled" ]] \
        || fail "El timer CD debe estar deshabilitado"

    SERVICE_STATE=$(systemctl show sj-deploy.service \
        -p ActiveState --value)

    [[ "$SERVICE_STATE" == "inactive" ||
       "$SERVICE_STATE" == "failed" ]] \
        || fail "Servicio CD activo"

    for helper in "$SUPERVISED_POLICY" "$SUPERVISED_COMPOSE" \
        "$SUPERVISED_PREPARATION" "$SUPERVISED_DB" \
        "$SUPERVISED_STATE" "$SUPERVISED_PROXY"; do

        [[ -f "$helper" && ! -L "$helper" && -x "$helper" ]] \
            || fail "Componente supervisado no instalado"

        [[ "$(stat -c '%a:%u:%g' "$helper")" == "755:0:0" ]] \
            || fail "Permisos de componente supervisado incorrectos"

    done

    [[ -z "${DOCKER_HOST:-}" &&
       -z "${DOCKER_CONTEXT:-}" ]] \
        || fail "Variables Docker externas no autorizadas"

    [[ "$(docker context show)" == "default" ]] \
        || fail "Contexto Docker no autorizado"

    DOCKER_ENDPOINT=$(docker context inspect default \
        --format '{{.Endpoints.docker.Host}}')

    [[ "$DOCKER_ENDPOINT" == unix://* ]] \
        || fail "Endpoint Docker no local"

fi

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

if is_supervised_mode; then

    [[ -s "$STATE/current.sha" &&
       -s "$STATE/current.image-id" ]] \
        || fail "Estado productivo incompleto"

    [[ "$(git_user rev-parse HEAD)" == "$OLD_SHA" ]] \
        || fail "Checkout e imagen activa no coinciden"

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

    if is_supervised_mode; then

        [[ "$TARGET_SHA" == "$SUPERVISED_SHA" ]] \
            || fail "SHA autorizado no coincide con origin/main"

        [[ "$OLD_SHA" != "$TARGET_SHA" ]] \
            || fail "Version supervisada ya desplegada"

    fi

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

if is_supervised_mode; then

    log "Validando politica de despliegue supervisado"

    runuser -u "$DEPLOY_USER" -- \
        python3 -I "$SUPERVISED_POLICY" \
        --repo "$REPO" \
        --active "$OLD_SHA" \
        --target "$TARGET_SHA" \
        || fail "Politica supervisada rechazada"

else

    if ! git_user diff --quiet "$OLD_SHA" "$TARGET_SHA" -- "${PROTECTED_PATHS[@]}"; then
        git_user diff --name-only "$OLD_SHA" "$TARGET_SHA" -- "${PROTECTED_PATHS[@]}"
        fail "Cambios de esquema o infraestructura: revision manual"
    fi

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

    if (( rc != 0 )) &&
       [[ -e "$STATE/pending-release" ||
          -L "$STATE/pending-release" ]]; then

        if [[ "$MODE" == "--supervised" ]]; then

            local phase

            if phase=$(supervised_phase); then

                case "$phase" in

                    CUTOVER_STARTED|WEB_VERIFIED|ROLLBACK_STARTED)

                        if ! rollback_supervised_app; then
                            log "ALERTA: rollback supervisado no confirmado"
                        fi
                        ;;

                    *)
                        log "Operacion supervisada pendiente: $phase"
                        log "Se requiere reconciliacion antes de continuar"
                        ;;

                esac

            else
                log "ALERTA: estado supervisado no verificable"
            fi

        elif (( CUTOVER == 1 )); then

            if ! rollback_app; then
                log "ALERTA CRITICA: rollback no confirmado"
                log "Revisar pending-release antes de continuar"
            fi

        fi

    fi

    if [[ -e "$STATE/pending-release" ||
          -L "$STATE/pending-release" ]]; then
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

# Validacion independiente de la transicion supervisada.
# Las copias Compose permanecen bajo propiedad de root.

if is_supervised_mode; then

    OLD_COMPOSE="$BUILD_DIR/compose.old.yaml"
    NEW_COMPOSE="$BUILD_DIR/compose.new.yaml"

    git_user show "$OLD_SHA:compose.vps-app.yaml" \
        > "$OLD_COMPOSE"

    git_user show "$TARGET_SHA:compose.vps-app.yaml" \
        > "$NEW_COMPOSE"

    [[ -f "$STATE/compose.vps-app.yaml" &&
       ! -L "$STATE/compose.vps-app.yaml" ]] \
        || fail "Compose productivo no disponible"

    cmp -s "$OLD_COMPOSE" "$STATE/compose.vps-app.yaml" \
        || fail "Compose productivo distinto de la version activa"

    python3 -I "$SUPERVISED_COMPOSE" \
        --old-compose "$OLD_COMPOSE" \
        --new-compose "$NEW_COMPOSE" \
        --env-file "$ENV_FILE" \
        --project-directory "$REPO" \
        --old-tag "$OLD_TAG" \
        --target-tag "$TARGET_TAG" \
        || fail "Transicion Compose rechazada"

    DB_CONTAINER_ID=$(docker inspect sj-db \
        --format '{{.Id}}')

    python3 -I "$SUPERVISED_PREPARATION" \
        --state-dir "$STATE" \
        --recovery-dir "$BUILD_DIR" \
        --old-sha "$OLD_SHA" \
        --old-image-id "$OLD_ID" \
        --db-container-id "$DB_CONTAINER_ID" \
        || fail "Preparacion de recuperacion rechazada"

    (
        cd "$BUILD_DIR"
        sha256sum --check --quiet SHA256SUMS
    ) || fail "Integridad de recuperacion incorrecta"

    log "OK: Archivos de recuperacion verificados"

    verify_supervised_proxy \
        || fail "Proxy Caddy no autorizado"

    log "SUPERVISED PRECHECK: PASS"

    if [[ "$MODE" == "--supervised-check" ]]; then

        log "Sin cambios en contenedores ni base de datos"

        exit 0

    fi

fi

# Para las modalidades ordinarias, Compose es identico
# entre el commit activo y el destino.
# No leer el checkout mutable para ejecutar Compose como root.
if [[ "$MODE" == "--supervised" ]]; then

    build_target_image

else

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

    build_target_image

fi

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
[[ -f "$DB_LOCK" && ! -L "$DB_LOCK" ]] \
    || fail "Archivo de bloqueo PostgreSQL invalido"

exec 7<"$DB_LOCK"
flock -w 120 7 || fail "Operacion PostgreSQL activa"

if [[ "$MODE" == "--supervised" ]]; then

    run_supervised_release \
        || fail "Despliegue supervisado no confirmado"

    log "Respaldo PostgreSQL: $AFTER"
    log "Tunupa Data permanece operativo"

    exit 0

fi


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
