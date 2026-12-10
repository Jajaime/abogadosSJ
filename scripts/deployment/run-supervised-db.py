#!/usr/bin/env python3

"""Ejecucion controlada de migraciones PostgreSQL SJ."""

import argparse
import json
import os
import re
import stat
import subprocess

from pathlib import Path
from urllib.parse import unquote, urlsplit


DB_NAME = "sj_abogados"
ADMIN_USER = "sj_abogados_admin"
RUNTIME_USER = "sj_abogados_user"
NETWORK = "sj-private"
PROXY_NETWORK = "sj-proxy"

DB_CONTAINER = "sj-db"
WEB_CONTAINER = "sj-web"

TEMPORARY_LABEL = "sj-abogados.purpose=supervised-db"

STATE_DIR = "/var/lib/sj-abogados/deployment"

STATE_HELPER = (
    "/usr/local/libexec/sj-supervised-release-state"
)

SQL_FILE = Path(
    "/usr/local/share/sj-abogados/"
    "verify-rate-limit-permissions.sql"
)

ENVIRONMENT = {
    "PATH": "/usr/local/sbin:/usr/local/bin:"
            "/usr/sbin:/usr/bin:/sbin:/bin",
    "HOME": "/root",
}


class DatabaseOperationError(Exception):
    """Operacion PostgreSQL no autorizada."""


def require(condition, message):
    if not condition:
        raise DatabaseOperationError(message)


def validate_image_id(value):
    require(
        re.fullmatch(r"sha256:[a-f0-9]{64}", value),
        "ID de imagen invalido",
    )


def validate_container_id(value):
    require(
        re.fullmatch(r"[a-f0-9]{64}", value),
        "ID de contenedor invalido",
    )


def run_command(command, payload=None, timeout=60):
    try:
        result = subprocess.run(
            command,
            input=payload,
            capture_output=True,
            env=ENVIRONMENT,
            timeout=timeout,
            check=False,
        )

    except (OSError, subprocess.TimeoutExpired):
        raise DatabaseOperationError(
            "Operacion externa no confirmada"
        ) from None

    require(
        result.returncode == 0,
        "Operacion externa rechazada",
    )

    return result.stdout


def docker(*arguments, payload=None, timeout=60):
    return run_command(
        ["docker", "--context", "default", *arguments],
        payload=payload,
        timeout=timeout,
    )


def inspect_object(*arguments):
    try:
        values = json.loads(docker(*arguments))

        require(
            isinstance(values, list)
            and len(values) == 1
            and isinstance(values[0], dict),
            "Respuesta Docker inesperada",
        )

        return values[0]

    except (ValueError, UnicodeError):
        raise DatabaseOperationError(
            "Respuesta Docker invalida"
        ) from None


def environment_value(container, name):
    prefix = name + "="

    values = [
        item[len(prefix):]
        for item in container["Config"]["Env"]
        if item.startswith(prefix)
    ]

    require(
        len(values) == 1,
        f"Variable ausente o duplicada: {name}",
    )

    return values[0]


def validate_password(password):
    require(
        isinstance(password, str)
        and 0 < len(password) <= 1024
        and not any(
            char in password
            for char in ("\r", "\n", "\0")
        ),
        "Credencial invalida",
    )

    return password


def admin_password(container):
    require(
        environment_value(
            container, "POSTGRES_USER"
        ) == ADMIN_USER,
        "Usuario administrador inesperado",
    )

    require(
        environment_value(
            container, "POSTGRES_DB"
        ) == DB_NAME,
        "Base PostgreSQL inesperada",
    )

    return validate_password(
        environment_value(
            container, "POSTGRES_PASSWORD"
        )
    )


def runtime_password(container):
    value = environment_value(
        container, "DATABASE_URL"
    )

    try:
        url = urlsplit(value)

        require(
            url.scheme in ("postgresql", "postgres")
            and url.hostname == "db"
            and url.port == 5432
            and url.path == "/" + DB_NAME
            and url.username == RUNTIME_USER
            and url.query == "schema=public"
            and not url.fragment,
            "Destino de conexion no autorizado",
        )

        password = unquote(
            url.password or "",
            errors="strict",
        )

    except (ValueError, UnicodeError):
        raise DatabaseOperationError(
            "URL PostgreSQL invalida"
        ) from None

    return validate_password(password)


def validate_topology(db, web, network, db_id, old_id):
    require(
        db["Id"] == db_id,
        "Contenedor PostgreSQL reemplazado",
    )

    require(
        web["Image"] == old_id,
        "Imagen web activa inesperada",
    )

    require(
        db["Name"] == "/" + DB_CONTAINER
        and web["Name"] == "/" + WEB_CONTAINER,
        "Contenedores incorrectos",
    )

    for container in (db, web):
        require(
            container["State"]["Running"] is True
            and container["State"]["Health"]["Status"]
                == "healthy",
            "Contenedor no saludable",
        )

        require(
            not container["HostConfig"].get(
                "PortBindings"
            ),
            "Puertos publicados no autorizados",
        )

    require(
        network["Name"] == NETWORK
        and network["Internal"] is True
        and network["Driver"] == "bridge",
        "Red PostgreSQL no autorizada",
    )

    require(
        set(network["Containers"])
        == {db["Id"], web["Id"]},
        "Miembros de red inesperados",
    )

    require(
        set(db["NetworkSettings"]["Networks"])
        == {NETWORK},
        "Redes PostgreSQL inesperadas",
    )

    require(
        set(web["NetworkSettings"]["Networks"])
        == {NETWORK, PROXY_NETWORK},
        "Redes web inesperadas",
    )

    aliases = db["NetworkSettings"]["Networks"][
        NETWORK
    ].get("Aliases") or []

    require(
        "db" in aliases,
        "Alias PostgreSQL no disponible",
    )


def validate_pending(data, db_id, old_id, target_id):
    require(
        data["mode"] == "supervised"
        and data["phase"] == "MIGRATION_STARTED",
        "Fase de migracion no autorizada",
    )

    require(
        data["db_container_id"] == db_id
        and data["previous_image_id"] == old_id
        and data["target_image_id"] == target_id,
        "Estado pendiente inconsistente",
    )


def verify_private_file(path):
    info = path.lstat()

    require(
        stat.S_ISREG(info.st_mode)
        and info.st_uid == os.geteuid()
        and stat.S_IMODE(info.st_mode) == 0o600
        and 0 < info.st_size <= 65536,
        "Archivo SQL no autorizado",
    )


def run_temporary(
    image_id,
    entrypoint,
    arguments,
    payload,
    user,
    memory,
):
    validate_image_id(image_id)

    container_id = docker(
        "create",
        "--interactive",
        "--pull", "never",
        "--network", NETWORK,
        "--restart", "no",
        "--init",
        "--memory", memory,
        "--memory-swap", memory,
        "--cpus", "1.0",
        "--user", user,
        "--cap-drop", "ALL",
        "--security-opt",
        "no-new-privileges:true",
        "--label",
        TEMPORARY_LABEL,
        "--entrypoint", entrypoint,
        image_id,
        *arguments,
    ).decode("ascii").strip()

    validate_container_id(container_id)

    try:
        output = docker(
            "start",
            "--attach",
            "--interactive",
            container_id,
            payload=payload,
            # Permitir migrate deploy y migrate status.
            timeout=480,
        )

        state = inspect_object(
            "inspect", "--type", "container",
            container_id,
        )["State"]

        require(
            not state["Running"]
            and state["ExitCode"] == 0,
            "Contenedor temporal fallo",
        )

        return output

    finally:
        docker(
            "rm", "--force", "--volumes",
            container_id,
        )


def execute(mode, db_id, old_id, target_id):
    validate_container_id(db_id)
    validate_image_id(old_id)
    validate_image_id(target_id)

    require(
        old_id != target_id,
        "Imagen anterior y destino identicas",
    )

    require(
        mode in ("check", "apply", "permissions"),
        "Operacion no autorizada",
    )

    if mode != "check":
        pending = json.loads(
            run_command([
                "/usr/bin/python3",
                "-I",
                STATE_HELPER,
                "--state-dir",
                STATE_DIR,
                "status",
            ])
        )

        validate_pending(
            pending, db_id, old_id, target_id
        )

    db = inspect_object(
        "inspect", "--type", "container", DB_CONTAINER
    )

    web = inspect_object(
        "inspect", "--type", "container", WEB_CONTAINER
    )

    network = inspect_object(
        "network", "inspect", NETWORK
    )

    validate_topology(
        db, web, network, db_id, old_id
    )

    if mode in ("check", "apply"):
        password = admin_password(db)

        marker = (
            b"RESULTADO PRECHECK: PASS"
            if mode == "check"
            else b"RESULTADO MIGRACION: PASS"
        )

        output = run_temporary(
            target_id,
            "node",
            [
                "scripts/deployment/migrate-rate-limit.cjs",
                "--" + mode,
            ],
            password.encode("utf-8"),
            "1000:1000",
            "1024m",
        )

    else:
        password = runtime_password(web)

        verify_private_file(SQL_FILE)

        sql = SQL_FILE.read_bytes()

        marker = b"RESULTADO PERMISSIONS CHECK: PASS"

        output = run_temporary(
            db["Image"],
            "sh",
            [
                "-ec",
                '''
IFS= read -r PGPASSWORD
export PGPASSWORD
export PGCONNECT_TIMEOUT=10
export PGOPTIONS="-c search_path=pg_catalog,public"

exec psql -X --no-password \
    -h db \
    -U sj_abogados_user \
    -d sj_abogados \
    -v ON_ERROR_STOP=1 \
    -f -
''',
            ],
            password.encode("utf-8") + b"\n" + sql,
            "65534:65534",
            "128m",
        )

    require(
        marker in output.splitlines(),
        "Resultado PostgreSQL no confirmado",
    )

    require(
        docker(
            "inspect",
            "--format", "{{.Id}}",
            DB_CONTAINER,
        ).decode().strip() == db_id,
        "Identidad PostgreSQL modificada",
    )

    print("OK: Identidad PostgreSQL conservada")
    print("OK: Contenedor temporal eliminado")
    print(marker.decode("ascii"))


def main():
    parser = argparse.ArgumentParser(
        description="Ejecutar operaciones PostgreSQL SJ"
    )

    parser.add_argument(
        "--mode",
        choices=("check", "apply", "permissions"),
        required=True,
    )

    parser.add_argument(
        "--db-container-id",
        required=True,
    )

    parser.add_argument(
        "--old-image-id",
        required=True,
    )

    parser.add_argument(
        "--target-image-id",
        required=True,
    )

    args = parser.parse_args()

    try:
        require(
            os.geteuid() == 0,
            "Ejecutar mediante orquestador autorizado",
        )

        execute(
            args.mode,
            args.db_container_id,
            args.old_image_id,
            args.target_image_id,
        )

    except DatabaseOperationError as error:
        print(f"ERROR: {error}")
        return 1

    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        UnicodeError,
    ):
        print("ERROR: Operacion PostgreSQL no confirmada")
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
