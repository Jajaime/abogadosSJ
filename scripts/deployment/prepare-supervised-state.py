#!/usr/bin/env python3

"""Preparar archivos de recuperacion para despliegues SJ."""

import argparse
import hashlib
import os
import re
import stat

from pathlib import Path


STATE_PATTERNS = {
    "current.sha": r"[a-f0-9]{40}",
    "previous.sha": r"[a-f0-9]{40}",
    "current.image-id": r"sha256:[a-f0-9]{64}",
    "previous.image-id": r"sha256:[a-f0-9]{64}",
    "last-backup": (
        r"sj-daily-[0-9]{8}T[0-9]{6}Z-"
        r"[A-Za-z0-9]{8}"
    ),
}


class PreparationError(Exception):
    """Preparacion de recuperacion no autorizada."""


def require(condition, message):
    if not condition:
        raise PreparationError(message)


def verify_directory(path):
    info = path.lstat()

    require(
        stat.S_ISDIR(info.st_mode)
        and info.st_uid == os.geteuid()
        and stat.S_IMODE(info.st_mode) == 0o700,
        "Directorio de recuperacion no autorizado",
    )


def read_private(path):
    fd = os.open(
        path,
        os.O_RDONLY
        | os.O_NOFOLLOW
        | os.O_NONBLOCK,
    )

    with os.fdopen(fd, "rb") as source:
        info = os.fstat(source.fileno())

        require(
            stat.S_ISREG(info.st_mode)
            and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o600
            and 0 < info.st_size <= 65536,
            f"Archivo de recuperacion invalido: {path.name}",
        )

        return source.read(65537)


def write_private(path, content):
    fd = os.open(
        path,
        os.O_WRONLY
        | os.O_CREAT
        | os.O_EXCL
        | os.O_NOFOLLOW,
        0o600,
    )

    with os.fdopen(fd, "wb") as destination:
        os.fchmod(destination.fileno(), 0o600)
        destination.write(content)
        destination.flush()
        os.fsync(destination.fileno())


def sync_directory(path):
    fd = os.open(
        path,
        os.O_RDONLY | os.O_DIRECTORY,
    )

    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def prepare(
    state,
    recovery,
    old_sha,
    old_image_id,
    db_container_id,
):
    state = Path(state).absolute()
    recovery = Path(recovery).absolute()

    verify_directory(state)
    verify_directory(recovery)

    require(
        recovery.parent == state
        and re.fullmatch(
            r"build-[A-Za-z0-9]{8}",
            recovery.name,
        ),
        "Ruta de recuperacion no autorizada",
    )

    require(
        re.fullmatch(
            r"[a-f0-9]{64}",
            db_container_id,
        ),
        "ID PostgreSQL invalido",
    )

    before = recovery / "state-before"

    verify_directory(before)

    require(
        not any(before.iterdir()),
        "Directorio de estado anterior no vacio",
    )

    pending = state / "pending-release"

    require(
        not pending.exists()
        and not pending.is_symlink(),
        "Existe un despliegue pendiente",
    )

    snapshots = {}

    for name, pattern in STATE_PATTERNS.items():

        content = read_private(state / name)

        value = content.decode("ascii").strip()

        require(
            re.fullmatch(pattern, value),
            f"Estado anterior invalido: {name}",
        )

        snapshots[name] = content

    require(
        snapshots["current.sha"].decode().strip()
        == old_sha,
        "SHA activo distinto del estado",
    )

    require(
        snapshots["current.image-id"].decode().strip()
        == old_image_id,
        "Imagen activa distinta del estado",
    )

    old_compose = read_private(
        recovery / "compose.old.yaml"
    )

    new_compose = read_private(
        recovery / "compose.new.yaml"
    )

    persistent_compose = read_private(
        state / "compose.vps-app.yaml"
    )

    require(
        old_compose == persistent_compose,
        "Compose anterior distinto del persistente",
    )

    require(
        old_compose != new_compose,
        "Configuraciones Compose inesperadamente iguales",
    )

    artifacts = {
        "compose.old.yaml": old_compose,
        "compose.new.yaml": new_compose,
        "db.container-id": (
            db_container_id + "\n"
        ).encode(),
    }

    for name, content in snapshots.items():
        artifacts[f"state-before/{name}"] = content

    # Escribir solamente en el directorio de recuperacion.
    for name, content in artifacts.items():

        if name in (
            "compose.old.yaml",
            "compose.new.yaml",
        ):
            continue

        write_private(
            recovery / name,
            content,
        )

    manifest = "".join(
        f"{hashlib.sha256(content).hexdigest()}  {name}\n"
        for name, content
        in sorted(artifacts.items())
    )

    write_private(
        recovery / "SHA256SUMS",
        manifest.encode("ascii"),
    )

    sync_directory(before)
    sync_directory(recovery)
    sync_directory(state)

    return len(artifacts)


def main():
    parser = argparse.ArgumentParser(
        description="Preparar recuperacion supervisada SJ"
    )

    parser.add_argument("--state-dir", required=True)
    parser.add_argument("--recovery-dir", required=True)
    parser.add_argument("--old-sha", required=True)
    parser.add_argument("--old-image-id", required=True)
    parser.add_argument("--db-container-id", required=True)

    args = parser.parse_args()

    try:
        total = prepare(
            args.state_dir,
            args.recovery_dir,
            args.old_sha,
            args.old_image_id,
            args.db_container_id,
        )

    except PreparationError as error:
        print(f"ERROR: {error}")
        return 1

    except (OSError, UnicodeError):
        print("ERROR: Preparacion no confirmada")
        return 1

    print("OK: Estado anterior conservado")
    print("OK: Configuraciones Compose conservadas")
    print("OK: Identidad PostgreSQL registrada")
    print(f"OK: {total} archivos con SHA256")
    print("RESULTADO PREPARATION: PASS")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
