#!/usr/bin/env python3

"""Integracion real Docker/PostgreSQL del ejecutor SJ.

Ejecutar exclusivamente en el PC de desarrollo.
No requiere sudo ni credenciales productivas.
"""

import importlib.util
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

OLD_SHA = "f091462c61a9653294436696e113b4d960ee856b"
BASE_SHA = "d80f96a19c365b59b95801101028dbce7f8b90b7"

DOCKER = ["docker", "--context", "default"]

SUFFIX = secrets.token_hex(6)

LABEL = f"sj-abogados.purpose=wrapper-qa-{SUFFIX}"

DB = f"sj-qa-db-{SUFFIX}"
WEB = f"sj-qa-web-{SUFFIX}"

PRIVATE = f"sj-qa-private-{SUFFIX}"
PROXY = f"sj-qa-proxy-{SUFFIX}"

OLD_IMAGE = f"sj-wrapper-old-qa:{SUFFIX}"
NEW_IMAGE = f"sj-wrapper-new-qa:{SUFFIX}"

ADMIN_PASSWORD = secrets.token_hex(32)
RUNTIME_PASSWORD = secrets.token_hex(32)


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def command(
    arguments,
    payload=None,
    env=None,
    timeout=60,
    live=False,
):
    result = subprocess.run(
        arguments,
        cwd=ROOT,
        input=payload,
        env=env,
        capture_output=not live,
        timeout=timeout,
        check=False,
    )

    require(
        result.returncode == 0,
        "Comando no confirmado: "
        + " ".join(arguments[:3]),
    )

    return result.stdout or b""


def docker(*arguments, **kwargs):
    return command(
        DOCKER + list(arguments),
        **kwargs,
    )


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(
        name, path
    )

    require(
        spec is not None and spec.loader is not None,
        "Modulo no disponible",
    )

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    return module


def build_image(sha, tag, directory, candidate=False):

    directory.mkdir(mode=0o700)

    archive = directory.parent / (directory.name + ".tar")

    command([
        "git",
        "archive",
        "--format=tar",
        "-o",
        str(archive),
        sha,
    ])

    command([
        "tar",
        "-xf",
        str(archive),
        "-C",
        str(directory),
    ])

    archive.unlink()

    if candidate:
        shutil.copy2(
            ROOT / "scripts/deployment/migrate-rate-limit.cjs",
            directory / "scripts/deployment/migrate-rate-limit.cjs",
        )

    docker(
        "build",
        "--progress=plain",
        "-t",
        tag,
        str(directory),
        timeout=1200,
        live=True,
    )

    return docker(
        "image",
        "inspect",
        tag,
        "--format",
        "{{.Id}}",
    ).decode().strip()


def wait_healthy(container):

    for _ in range(90):

        status = docker(
            "inspect",
            "--format",
            "{{.State.Health.Status}}",
            container,
        ).decode().strip()

        if status == "healthy":
            return

        time.sleep(2)

    raise RuntimeError(
        f"Contenedor QA no saludable: {container}"
    )


def sql(query):

    return docker(
        "exec",
        "-i",
        DB,
        "psql",
        "-X",
        "--no-password",
        "-U",
        "sj_abogados_admin",
        "-d",
        "sj_abogados",
        "-Atq",
        "-v",
        "ON_ERROR_STOP=1",
        payload=query.encode(),
    ).decode().strip()


def migration_count():

    return int(sql(
        'SELECT COUNT(*) '
        'FROM public."_prisma_migrations";'
    ))


def history_fingerprint():

    return sql('''
SELECT md5(
    string_agg(
        id || checksum || finished_at::text,
        chr(10)
        ORDER BY migration_name
    )
)
FROM public."_prisma_migrations";
''')


def cleanup():

    print("=== Retirando recursos exclusivos QA ===")

    for kind in ("container", "network"):

        args = (
            ["ps", "-aq"]
            if kind == "container"
            else ["network", "ls", "-q"]
        )

        ids = docker(
            *args,
            "--filter",
            f"label={LABEL}",
        ).decode().split()

        for resource_id in ids:

            if kind == "container":
                docker(
                    "rm", "-f", "-v",
                    resource_id,
                )
            else:
                docker(
                    "network", "rm",
                    resource_id,
                )

    for image in (OLD_IMAGE, NEW_IMAGE):

        result = subprocess.run(
            DOCKER + ["image", "inspect", image],
            capture_output=True,
            check=False,
        )

        if result.returncode == 0:
            docker("image", "rm", image)

    print("OK: Recursos QA retirados")


def preflight():

    require(
        os.geteuid() != 0,
        "No ejecutar mediante sudo",
    )

    require(
        not os.environ.get("DOCKER_HOST")
        and not os.environ.get("DOCKER_CONTEXT"),
        "Variables Docker externas no autorizadas",
    )

    require(
        command([
            "docker", "context", "show"
        ]).decode().strip() == "default",
        "Contexto Docker incorrecto",
    )

    endpoint = command([
        "docker", "context", "inspect", "default",
        "--format", "{{.Endpoints.docker.Host}}",
    ]).decode().strip()

    require(
        endpoint.startswith("unix://"),
        "Docker no local",
    )

    require(
        command([
            "git", "branch", "--show-current"
        ]).decode().strip()
        == "feature/supervised-vps-deployment",
        "Rama incorrecta",
    )

    require(
        command([
            "git", "rev-parse", "HEAD"
        ]).decode().strip() == BASE_SHA,
        "Commit base inesperado",
    )

    for image in (OLD_IMAGE, NEW_IMAGE):
        result = subprocess.run(
            DOCKER + ["image", "inspect", image],
            capture_output=True,
            check=False,
        )

        require(
            result.returncode != 0,
            "Etiqueta QA ya existente",
        )

    print("OK: Preflight local aprobado")


def main():

    require(
        sys.argv[1:] in ([], ["--with-proxy"]),
        "Argumentos QA no autorizados",
    )

    preflight()

    pg_image = docker(
        "image", "inspect", "postgres:16-alpine",
        "--format", "{{.Id}}",
    ).decode().strip()

    wrapper = load_module(
        "qa_db_wrapper",
        ROOT / "scripts/deployment/run-supervised-db.py",
    )

    state_module = load_module(
        "qa_release_state",
        ROOT / "scripts/deployment/supervised-release-state.py",
    )

    with tempfile.TemporaryDirectory(
        prefix="sj-wrapper-qa-"
    ) as temporary:

        directory = Path(temporary)

        try:

            print("=== Preparando imagenes ===")

            old_id = build_image(
                OLD_SHA,
                OLD_IMAGE,
                directory / "old",
            )

            target_id = build_image(
                BASE_SHA,
                NEW_IMAGE,
                directory / "new",
                candidate=True,
            )

            for network in (PRIVATE, PROXY):

                docker(
                    "network", "create",
                    "--internal",
                    "--label", LABEL,
                    network,
                )

            print("=== Preparando PostgreSQL aislado ===")

            db_env = {
                **os.environ,
                "POSTGRES_PASSWORD": ADMIN_PASSWORD,
            }

            db_id = docker(
                "run", "-d",
                "--name", DB,
                "--network", PRIVATE,
                "--network-alias", "db",
                "--label", LABEL,
                "--restart", "no",
                "--memory", "512m",
                "--cpus", "0.5",
                "--tmpfs",
                "/var/lib/postgresql/data:rw,size=512m",
                "--health-cmd",
                "pg_isready -h 127.0.0.1 "
                "-U sj_abogados_admin -d sj_abogados",
                "--health-interval", "2s",
                "--health-retries", "30",
                "-e", "POSTGRES_USER=sj_abogados_admin",
                "-e", "POSTGRES_DB=sj_abogados",
                "-e", "POSTGRES_PASSWORD",
                pg_image,
                env=db_env,
            ).decode().strip()

            wait_healthy(DB)

            sql(f'''
CREATE ROLE sj_abogados_user
    LOGIN NOSUPERUSER NOCREATEDB
    NOCREATEROLE NOREPLICATION NOBYPASSRLS
    PASSWORD '{RUNTIME_PASSWORD}';

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

GRANT USAGE ON SCHEMA public
    TO sj_abogados_user;

ALTER DEFAULT PRIVILEGES
    FOR ROLE sj_abogados_admin
    IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLES TO sj_abogados_user;

ALTER DEFAULT PRIVILEGES
    FOR ROLE sj_abogados_admin
    IN SCHEMA public
    GRANT SELECT, USAGE
    ON SEQUENCES TO sj_abogados_user;
''')

            print("=== Aplicando esquema original ===")

            docker(
                "run", "--rm", "-i",
                "--network", PRIVATE,
                "--label", LABEL,
                "--memory", "1024m",
                "--cpus", "1.0",
                "--entrypoint", "node",
                old_id,
                "-e",
                '''
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const password = fs.readFileSync(0, "utf8");

const url = "postgresql://sj_abogados_admin:"
    + encodeURIComponent(password)
    + "@db:5432/sj_abogados?schema=public";

const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    {
        env: {
            ...process.env,
            DATABASE_URL: url,
            CHECKPOINT_DISABLE: "1"
        },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 180000
    }
);

process.exit(result.error || result.status !== 0 ? 1 : 0);
''',
                payload=ADMIN_PASSWORD.encode(),
                timeout=240,
            )

            require(
                migration_count() == 23,
                "Historial inicial incorrecto",
            )

            sql('''
REVOKE ALL ON public."_prisma_migrations"
    FROM sj_abogados_user;

INSERT INTO public."Usuario" (
    id, email, roles, "createdAt"
)
VALUES (
    'qa-wrapper-user',
    'qa-wrapper@example.invalid',
    ARRAY['user'],
    CURRENT_TIMESTAMP
);
''')

            initial_history = history_fingerprint()

            print("PASS: 23 migraciones originales")

            print("=== Iniciando aplicacion anterior ===")

            web_env = {
                **os.environ,
                "DATABASE_URL":
                    "postgresql://sj_abogados_user:"
                    + RUNTIME_PASSWORD
                    + "@db:5432/sj_abogados?schema=public",
                "JWT_SECRETS":
                    "qa:" + secrets.token_hex(48),
            }

            docker(
                "run", "-d",
                "--name", WEB,
                "--network", PRIVATE,
                "--label", LABEL,
                "--restart", "no",
                "--memory", "1024m",
                "--cpus", "1.0",
                "--cap-drop", "ALL",
                "--security-opt",
                "no-new-privileges:true",
                "--health-cmd",
                """node -e "fetch('http://127.0.0.1:3000/auth/login').then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))" """,
                "--health-interval", "3s",
                "--health-retries", "30",
                "-e", "DATABASE_URL",
                "-e", "JWT_SECRETS",
                "-e", "JWT_CURRENT_KID=qa",
                "-e", "JWT_ISSUER=sj-abogados-qa",
                "-e", "JWT_AUDIENCE=sj-abogados-qa",
                "-e", "JWT_ACCESS_TOKEN_TTL=15m",
                "-e", "JWT_REFRESH_TOKEN_TTL=7d",
                "-e", "JWT_SESSION_REFRESH_TOKEN_TTL=1d",
                "-e", "JWT_CLOCK_TOLERANCE=60s",
                old_id,
                env=web_env,
            )

            docker(
                "network", "connect",
                PROXY, WEB,
            )

            wait_healthy(WEB)

            state_dir = directory / "deployment"
            state_dir.mkdir(mode=0o700)

            recovery = state_dir / "build-Ab123456"
            recovery.mkdir(mode=0o700)

            sql_file = directory / "permissions.sql"

            shutil.copyfile(
                ROOT / "scripts/deployment/verify-rate-limit-permissions.sql",
                sql_file,
            )

            sql_file.chmod(0o600)

            # Configuracion exclusiva de esta instancia
            # importada en el ambiente de pruebas.

            wrapper.DB_CONTAINER = DB
            wrapper.WEB_CONTAINER = WEB
            wrapper.NETWORK = PRIVATE
            wrapper.PROXY_NETWORK = PROXY
            wrapper.TEMPORARY_LABEL = LABEL

            wrapper.STATE_DIR = str(state_dir)

            wrapper.STATE_HELPER = str(
                ROOT / "scripts/deployment/supervised-release-state.py"
            )

            wrapper.SQL_FILE = sql_file

            wrapper.ENVIRONMENT = {
                "PATH": os.environ["PATH"],
                "HOME": str(Path.home()),
            }

            state = state_module.ReleaseState(
                state_dir
            )

            def execute(mode):

                wrapper.execute(
                    mode,
                    db_id,
                    old_id,
                    target_id,
                )

            print("=== DB-QA-01: Precheck real ===")

            execute("check")

            require(
                migration_count() == 23
                and history_fingerprint() == initial_history,
                "Precheck modifico historial",
            )

            print("PASS: Precheck sin modificaciones")

            print("=== DB-QA-02: Rechazar apply sin estado ===")

            try:
                execute("apply")
            except wrapper.DatabaseOperationError:
                pass
            else:
                raise RuntimeError(
                    "Migracion sin estado autorizada"
                )

            require(
                migration_count() == 23
                and history_fingerprint() == initial_history,
                "Migracion no autorizada modifico historial",
            )

            print("PASS: Migracion no autorizada rechazada")

            state.initialize(
                previous=OLD_SHA,
                target=BASE_SHA,
                previous_image_id=old_id,
                target_image_id=target_id,
                db_container_id=db_id,
                backup="sj-daily-20261210T113000Z-Ab123456",
                recovery_dir=str(recovery),
            )

            state.advance(
                "PREPARED",
                "MIGRATION_STARTED",
            )

            print("=== DB-QA-03: Aplicar migracion ===")

            execute("apply")

            require(
                migration_count() == 24,
                "Migracion 24 no confirmada",
            )

            migrated_history = history_fingerprint()

            print("PASS: Migracion real 23 -> 24")

            print("=== DB-QA-04: Validar permisos ===")

            execute("permissions")

            print("PASS: Conexion restringida autenticada")

            print("=== DB-QA-05: Verificar idempotencia ===")

            execute("check")
            execute("apply")

            require(
                migration_count() == 24
                and history_fingerprint() == migrated_history,
                "Historial alterado",
            )

            print("PASS: Segunda aplicacion sin cambios")

            print("=== DB-QA-06: Permisos insuficientes ===")

            sql('''
REVOKE DELETE ON public."LoginRateLimit"
FROM sj_abogados_user;
''')

            try:
                execute("permissions")
            except wrapper.DatabaseOperationError:
                pass
            else:
                raise RuntimeError(
                    "Permisos insuficientes aceptados"
                )

            sql('''
GRANT DELETE ON public."LoginRateLimit"
TO sj_abogados_user;
''')

            execute("permissions")

            print("PASS: Permiso incorrecto rechazado y recuperado")

            print("=== DB-QA-07: Conservacion de datos ===")

            require(
                sql('''
SELECT COUNT(*)
FROM public."Usuario"
WHERE id = 'qa-wrapper-user';
''') == "1",
                "Registro original no conservado",
            )

            require(
                sql('''
SELECT COUNT(*)
FROM public."LoginRateLimit";
''') == "0",
                "Registros de prueba persistentes",
            )

            require(
                docker(
                    "inspect", "--format", "{{.Id}}", DB
                ).decode().strip() == db_id,
                "PostgreSQL fue reemplazado",
            )

            remaining = set(docker(
                "ps", "-aq",
                "--no-trunc",
                "--filter", f"label={LABEL}",
            ).decode().split())

            web_id = docker(
                "inspect", "--format", "{{.Id}}", WEB
            ).decode().strip()

            require(
                remaining == {db_id, web_id},
                "Contenedores auxiliares no eliminados",
            )

            state.advance(
                "MIGRATION_STARTED",
                "MIGRATION_VERIFIED",
            )

            print("PASS: Datos e identidad conservados")
            print("PASS: Sin contenedores auxiliares pendientes")

            if sys.argv[1:] == ["--with-proxy"]:

                from qa_supervised_proxy import run_proxy_qa

                run_proxy_qa(
                    docker=docker,
                    sql=sql,
                    wait_healthy=wait_healthy,
                    directory=directory,
                    label=LABEL,
                    suffix=SUFFIX,
                    db=DB,
                    web=WEB,
                    private=PRIVATE,
                    proxy=PROXY,
                    target_id=target_id,
                    web_env=web_env,
                    db_id=db_id,
                    web_id=web_id,
                )

        finally:
            cleanup()

    print("RESULTADO SUPERVISED DB INTEGRATION: PASS")


if __name__ == "__main__":
    main()
