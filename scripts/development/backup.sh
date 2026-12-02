#!/usr/bin/env bash
set -euo pipefail
umask 077

PROJECT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
ROOT="$HOME/.local/share/abogadossj-backups"

cd "$PROJECT"

COMPOSE=(
  docker compose
  -p abogadossj-dev
  -f compose.dev.yaml
)

case "${1:-}" in
  -h|--help|help)
    echo "ABOGADOS SJ - Respaldo cifrado"
    echo "Uso:"
    echo "  abogadossj-backup"
    echo "  abogadossj-backup --self-test"
    echo "  abogadossj-backup --help"
    exit 0
    ;;
  --self-test)
    MODE="self-test"
    ;;
  "")
    MODE="backup"
    ;;
  *)
    echo "ERROR: argumento desconocido."
    exit 2
    ;;
esac

test "$#" -le 1

command -v gpg >/dev/null
command -v flock >/dev/null

mkdir -p -m 700 "$ROOT"

test ! -L "$ROOT"
test "$(stat -c '%a' "$ROOT")" = 700
test "$(stat -c '%u' "$ROOT")" = "$(id -u)"

exec 9>"$ROOT/.backup.lock"

if ! flock -n 9; then
  echo "ERROR: otro respaldo esta en ejecucion."
  exit 1
fi

if ! GPG_TTY="$(tty < /dev/tty)"; then
  echo "ERROR: se necesita una terminal interactiva."
  exit 1
fi

export GPG_TTY

TMP="$(mktemp -d "$ROOT/.pending-XXXXXXXX")"

cleanup() {
  if [[ -n "${TMP:-}" && -d "$TMP" ]]; then
    rm -rf -- "$TMP"
  fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Solicitar la contrasena directamente desde la terminal.
# No exportar ni registrar los valores sensibles.
set +x
set +a

unset BACKUP_PASSPHRASE BACKUP_CONFIRM

IFS= read -r -s -p "Contrasena de cifrado: " \
  BACKUP_PASSPHRASE < /dev/tty

printf '\n' >&2

IFS= read -r -s -p "Confirmar contrasena: " \
  BACKUP_CONFIRM < /dev/tty

printf '\n' >&2

if [[ "$BACKUP_PASSPHRASE" != "$BACKUP_CONFIRM" ]]; then
  echo "ERROR: las contrasenas no coinciden."
  exit 1
fi

if [[ ${#BACKUP_PASSPHRASE} -lt 16 ]]; then
  echo "ERROR: utilizar al menos 16 caracteres."
  exit 1
fi

unset BACKUP_CONFIRM

encrypt() {
  gpg \
    --batch \
    --no-tty \
    --pinentry-mode loopback \
    --passphrase-fd 3 \
    --no-symkey-cache \
    --symmetric \
    --cipher-algo AES256 \
    --compress-algo none \
    --output "$1" \
    3< <(printf '%s\n' "$BACKUP_PASSPHRASE")
}

decrypt() {
  gpg \
    --batch \
    --no-tty \
    --pinentry-mode loopback \
    --passphrase-fd 3 \
    --no-symkey-cache \
    --output - \
    --decrypt "$1" \
    3< <(printf '%s\n' "$BACKUP_PASSPHRASE")
}

if [[ "$MODE" = "self-test" ]]; then

  echo "=== PRUEBA DE CIFRADO CON DATOS FICTICIOS ==="

  printf 'ABOGADOS_SJ_BACKUP_SELF_TEST\n' |
    encrypt "$TMP/test.gpg"

  test -s "$TMP/test.gpg"

  (
    cd "$TMP"
    sha256sum test.gpg > SHA256SUMS
    sha256sum -c SHA256SUMS
  )

  RESULTADO="$(decrypt "$TMP/test.gpg")"

  test "$RESULTADO" = "ABOGADOS_SJ_BACKUP_SELF_TEST"

  echo "OK: cifrado AES256."
  echo "OK: integridad SHA256."
  echo "OK: descifrado correcto."
  echo "OK: sin acceso a PostgreSQL."
  echo "RESULTADO SELF-TEST: PASS"

  exit 0
fi

echo "=== VALIDACION DESTINO POSTGRESQL ==="

DB="$("${COMPOSE[@]}" ps -q db)"

test -n "$DB"

test "$(docker inspect "$DB" \
  --format '{{index .Config.Labels "com.docker.compose.project"}}')" \
  = abogadossj-dev

test "$(docker inspect "$DB" \
  --format '{{index .Config.Labels "com.docker.compose.service"}}')" \
  = db

test "$(docker inspect "$DB" \
  --format '{{.State.Health.Status}}')" \
  = healthy

IMAGE="$(docker inspect "$DB" --format '{{.Image}}')"

docker exec "$DB" sh -ec '
  test "$POSTGRES_USER" = abogadossj_dev
  test "$POSTGRES_DB" = abogadossj_dev
'

echo "OK: base abogadossj_dev identificada."

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="abogadossj_dev_${STAMP}.dump.gpg"
DEST="$ROOT/abogadossj_dev_${STAMP}_$$"

echo "=== GENERAR RESPALDO CIFRADO ==="

docker exec "$DB" sh -ec '
  exec pg_dump \
    --host=/var/run/postgresql \
    --port=5432 \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --format=custom \
    --compress=6 \
    --no-password
' | encrypt "$TMP/$NAME"

test -s "$TMP/$NAME"

echo "=== VALIDAR ARCHIVO POSTGRESQL AISLADO ==="

decrypt "$TMP/$NAME" |
  docker run --rm -i \
    --network none \
    --label abogadossj.purpose=backup-validation \
    --entrypoint pg_restore \
    "$IMAGE" \
    --exit-on-error \
    --file=/dev/null

echo "=== GENERAR SHA256 ==="

(
  cd "$TMP"
  sha256sum "$NAME" > SHA256SUMS
  sha256sum -c SHA256SUMS
)

cat > "$TMP/metadata.txt" <<META
project=abogadossj-dev
database=abogadossj_dev
created_utc=$STAMP
format=postgresql-custom
encryption=AES256
archive_read_validation=PASS
restore_test=NOT_PERFORMED
META

chmod 600 \
  "$TMP/$NAME" \
  "$TMP/SHA256SUMS" \
  "$TMP/metadata.txt"

test ! -e "$DEST"
test ! -L "$DEST"

mv -T -- "$TMP" "$DEST"

TMP=""

echo "=== RESPALDO COMPLETADO ==="
echo "$DEST"

ls -lh "$DEST"

echo "RESULTADO BACKUP: PASS"
