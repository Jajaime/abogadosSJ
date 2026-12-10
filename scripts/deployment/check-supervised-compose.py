#!/usr/bin/env python3

"""Validacion estructural de Docker Compose para despliegues SJ."""

import argparse
import copy
import json
import os
import re
import subprocess

from pathlib import Path


PROJECT = "sj-app"
SECRET_NAME = "LOGIN_RATE_LIMIT_SECRET"


class ComposeValidationError(Exception):
    """Configuracion Compose no autorizada."""


def validate_tag(tag: str) -> None:
    if not re.fullmatch(r"[a-f0-9]{12}", tag):
        raise ComposeValidationError(
            "Etiqueta de imagen invalida"
        )


def render_compose(
    compose_file: Path,
    env_file: Path,
    project_dir: Path,
    tag: str,
) -> dict:

    validate_tag(tag)

    for path in (compose_file, env_file):
        if not path.is_file():
            raise ComposeValidationError(
                "Archivo de configuracion no disponible"
            )

    if not project_dir.is_dir():
        raise ComposeValidationError(
            "Directorio de proyecto no disponible"
        )

    environment = {
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": str(Path.home()),
        "SJ_RELEASE_TAG": tag,
    }

    command = [
        "docker",
        "--context",
        "default",
        "compose",
        "--project-name",
        PROJECT,
        "--project-directory",
        str(project_dir.resolve()),
        "--env-file",
        str(env_file.resolve()),
        "-f",
        str(compose_file.resolve()),
        "config",
        "--format",
        "json",
    ]

    try:
        result = subprocess.run(
            command,
            env=environment,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise ComposeValidationError(
            "No se pudo ejecutar Docker Compose"
        ) from None

    if result.returncode != 0:
        raise ComposeValidationError(
            "Docker Compose rechazo la configuracion"
        )

    try:
        config = json.loads(result.stdout)
    except json.JSONDecodeError:
        raise ComposeValidationError(
            "Configuracion JSON invalida"
        ) from None

    if not isinstance(config, dict):
        raise ComposeValidationError(
            "Estructura Compose invalida"
        )

    return config


def get_web(config: dict) -> dict:
    if config.get("name") != PROJECT:
        raise ComposeValidationError(
            "Nombre de proyecto incorrecto"
        )

    services = config.get("services")

    if (
        not isinstance(services, dict)
        or set(services) != {"db", "web"}
    ):
        raise ComposeValidationError(
            "Servicios Docker no autorizados"
        )

    web = services["web"]

    if not isinstance(web, dict):
        raise ComposeValidationError(
            "Servicio web invalido"
        )

    if not isinstance(web.get("environment"), dict):
        raise ComposeValidationError(
            "Variables web invalidas"
        )

    return web


def validate_transition(
    old_config: dict,
    new_config: dict,
    old_tag: str,
    target_tag: str,
) -> None:

    validate_tag(old_tag)
    validate_tag(target_tag)

    if old_tag == target_tag:
        raise ComposeValidationError(
            "Las versiones deben ser diferentes"
        )

    old = copy.deepcopy(old_config)
    new = copy.deepcopy(new_config)

    old_web = get_web(old)
    new_web = get_web(new)

    if old_web.get("image") != f"sj-web:{old_tag}":
        raise ComposeValidationError(
            "Imagen anterior incorrecta"
        )

    if new_web.get("image") != f"sj-web:{target_tag}":
        raise ComposeValidationError(
            "Imagen destino incorrecta"
        )

    old_env = old_web["environment"]
    new_env = new_web["environment"]

    if SECRET_NAME in old_env:
        raise ComposeValidationError(
            "Variable HMAC inesperada en Compose anterior"
        )

    secret = new_env.get(SECRET_NAME)

    if (
        not isinstance(secret, str)
        or not re.fullmatch(r"[a-fA-F0-9]{64}", secret)
    ):
        raise ComposeValidationError(
            "Clave HMAC ausente o invalida"
        )

    # Normalizar exclusivamente cambios autorizados.

    new_web["image"] = old_web["image"]

    del new_env[SECRET_NAME]

    # La infraestructura restante debe ser identica.

    if old != new:
        raise ComposeValidationError(
            "Se detectaron cambios Compose no autorizados"
        )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Validar transicion Compose SJ"
    )

    parser.add_argument(
        "--old-compose",
        required=True,
        type=Path,
    )

    parser.add_argument(
        "--new-compose",
        required=True,
        type=Path,
    )

    parser.add_argument(
        "--env-file",
        required=True,
        type=Path,
    )

    parser.add_argument(
        "--project-directory",
        required=True,
        type=Path,
    )

    parser.add_argument(
        "--old-tag",
        required=True,
    )

    parser.add_argument(
        "--target-tag",
        required=True,
    )

    args = parser.parse_args()

    try:
        old = render_compose(
            args.old_compose,
            args.env_file,
            args.project_directory,
            args.old_tag,
        )

        new = render_compose(
            args.new_compose,
            args.env_file,
            args.project_directory,
            args.target_tag,
        )

        validate_transition(
            old,
            new,
            args.old_tag,
            args.target_tag,
        )

    except ComposeValidationError as error:
        print(f"ERROR: {error}")
        return 1

    print("OK: Proyecto sj-app autorizado")
    print("OK: Imagen anterior validada")
    print("OK: Imagen destino validada")
    print("OK: Configuracion HMAC valida")
    print("OK: PostgreSQL sin modificaciones")
    print("OK: Infraestructura restante identica")
    print("RESULTADO COMPOSE: PASS")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
