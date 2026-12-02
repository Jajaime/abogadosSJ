#!/usr/bin/env bash
set -euo pipefail

PROJECT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"

cd "$PROJECT"

COMPOSE=(
  docker compose
  -p abogadossj-dev
  -f compose.dev.yaml
)

WEB="abogadossj-dev-web-1"
VOLUME="abogadossj-dev_node_modules"

help() {
  cat <<'HELP'
ABOGADOS SJ - Ambiente de desarrollo

Uso: abogadossj <comando>

  start     Iniciar servicios
  stop      Detener servicios sin eliminar volumenes
  restart   Reiniciar solamente web
  status    Consultar estado
  logs      Seguir registros de Next.js
  shell     Abrir terminal del contenedor web
  check     Validar TypeScript y ESLint
  test      Ejecutar pruebas unitarias aisladas
  audit     Auditar dependencias
  build     Compilar en contenedor aislado
  backup    Respaldo cifrado de PostgreSQL
  help      Mostrar esta ayuda

Aplicacion: http://localhost:3003
HELP
}

isolated() (
  set -euo pipefail
  umask 077

  local mode="$1"
  local image mount snapshot

  image="$(docker inspect "$WEB" --format '{{.Image}}')"

  mount="$(docker inspect "$WEB" \
    --format '{{range .Mounts}}{{if eq .Destination "/workspace/node_modules"}}{{.Type}} {{.Name}}{{end}}{{end}}')"

  if [[ "$mount" != "volume $VOLUME" ]]; then
    echo "ERROR: volumen de dependencias inesperado."
    exit 1
  fi

  docker volume inspect "$VOLUME" >/dev/null

  snapshot="$(mktemp -d -t abogadossj-qa-XXXXXXXX)"

  trap 'rm -rf -- "$snapshot"' EXIT

  echo "=== PREPARAR COPIA TEMPORAL ==="

  python3 - "$snapshot" <<'PY'
import subprocess
import shutil
import sys
from pathlib import Path

root = Path.cwd().resolve()
destination = Path(sys.argv[1])

files = subprocess.check_output([
    "git", "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z"
]).split(b"\0")

count = 0

for raw in sorted(set(files)):
    if not raw:
        continue

    relative = Path(raw.decode("utf-8"))

    if any(
        part.startswith(".env")
        or part in {
            ".git",
            ".npmrc",
            "node_modules",
            ".next",
            "compose.local.yaml",
            "qa-docx-preview",
            "test-results",
            "playwright-report"
        }
        for part in relative.parts
    ):
        continue

    source = root / relative

    if source.is_symlink():
        raise SystemExit("ERROR: enlace simbolico inesperado.")

    if not source.exists():
        continue

    if source.resolve() != source or not source.is_file():
        raise SystemExit("ERROR: ruta de origen inesperada.")

    target = destination / relative

    target.parent.mkdir(parents=True, exist_ok=True)

    shutil.copy2(source, target)

    count += 1

(destination / "node_modules").mkdir(exist_ok=True)

print(f"Archivos copiados: {count}")
print("OK: archivos de entorno excluidos.")
PY

  export JWT_SECRETS="qa:$(python3 -c \
    'import secrets; print(secrets.token_urlsafe(48))')"

  local -a command

  case "$mode" in
    test)
      command=(
        npm test --
        tests
        --configLoader runner
        --no-cache
        --exclude '**/integration*.spec.*'
        --exclude '**/integration*.test.*'
        --exclude '**/integration/**'
        --exclude '**/e2e/**'
      )
      ;;

    build)
      command=(npm run build)
      ;;

    *)
      echo "ERROR: operacion aislada desconocida."
      exit 2
      ;;
  esac

  echo "=== EJECUCION AISLADA: $mode ==="
  echo "Red: none"
  echo "PostgreSQL: destino ficticio"
  echo "Dependencias: volumen de solo lectura"

  docker run --rm \
    --network none \
    --label abogadossj.purpose=local-validation \
    --user "$(id -u):$(id -g)" \
    --workdir /workspace \
    --mount "type=bind,source=$snapshot,target=/workspace" \
    --mount "type=volume,source=$VOLUME,target=/workspace/node_modules,readonly,volume-nocopy" \
    --env HOME=/tmp \
    --env JWT_SECRETS \
    --env JWT_CURRENT_KID=qa \
    --env NEXT_TELEMETRY_DISABLED=1 \
    --env DATABASE_URL="postgresql://qa:qa@127.0.0.1:1/qa_disabled?schema=public" \
    "$image" \
    "${command[@]}"
)

if [[ $# -gt 1 ]]; then
  help
  exit 2
fi

case "${1:-help}" in

  start)
    "${COMPOSE[@]}" up -d --no-recreate db web
    "${COMPOSE[@]}" ps
    ;;

  stop)
    "${COMPOSE[@]}" stop web db
    ;;

  restart)
    "${COMPOSE[@]}" restart web
    ;;

  status)
    "${COMPOSE[@]}" ps
    ;;

  logs)
    "${COMPOSE[@]}" logs --tail=100 -f web
    ;;

  shell)
    echo "ATENCION: contenedor con acceso a la BD habitual."
    "${COMPOSE[@]}" exec web sh
    ;;

  check)
    "${COMPOSE[@]}" exec -T web npm run typecheck
    "${COMPOSE[@]}" exec -T web npm run lint -- --quiet
    ;;

  test)
    isolated test
    ;;

  audit)
    echo "=== AUDITORIA PRODUCCION ==="
    "${COMPOSE[@]}" exec -T web \
      npm audit --omit=dev --audit-level=low

    echo "=== AUDITORIA COMPLETA ==="
    "${COMPOSE[@]}" exec -T web \
      npm audit --include=dev --audit-level=low
    ;;

  build)
    isolated build
    ;;

  backup)
    if [[ ! -x "$PROJECT/scripts/development/backup.sh" ]]; then
      echo "ERROR: respaldo cifrado pendiente de implementacion."
      exit 2
    fi

    exec "$PROJECT/scripts/development/backup.sh"
    ;;

  help|-h|--help)
    help
    ;;

  *)
    help
    exit 2
    ;;

esac
