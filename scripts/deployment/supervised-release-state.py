#!/usr/bin/env python3

"""Registro persistente de despliegues supervisados SJ."""

import argparse
import json
import os
import re
import stat
import tempfile

from datetime import datetime, timezone
from pathlib import Path


FILENAME = "pending-release"

TRANSITIONS = {
    "PREPARED": {
        "MIGRATION_STARTED",
    },
    "MIGRATION_STARTED": {
        "MIGRATION_VERIFIED",
    },
    "MIGRATION_VERIFIED": {
        "CUTOVER_STARTED",
    },
    "CUTOVER_STARTED": {
        "WEB_VERIFIED",
        "ROLLBACK_STARTED",
    },
    "WEB_VERIFIED": {
        "COMMIT_STARTED",
        "ROLLBACK_STARTED",
    },
    "COMMIT_STARTED": {
        "COMMIT_VERIFIED",
        "ROLLBACK_STARTED",
    },
    "COMMIT_VERIFIED": set(),
    "ROLLBACK_STARTED": {
        "ROLLBACK_VERIFIED",
    },
    "ROLLBACK_VERIFIED": set(),
}

PATTERNS = {
    "previous": r"[a-f0-9]{40}",
    "target": r"[a-f0-9]{40}",
    "previous_image_id": r"sha256:[a-f0-9]{64}",
    "target_image_id": r"sha256:[a-f0-9]{64}",
    "db_container_id": r"[a-f0-9]{64}",
    "backup": (
        r"sj-daily-[0-9]{8}T[0-9]{6}Z-"
        r"[A-Za-z0-9]{8}"
    ),
}


class StateError(Exception):
    """Estado persistente invalido."""


def utc_now():
    return datetime.now(timezone.utc).isoformat(
        timespec="seconds"
    )


def sync_directory(directory):
    fd = os.open(
        directory,
        os.O_RDONLY | os.O_DIRECTORY,
    )

    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class ReleaseState:

    def __init__(self, directory):
        self.directory = Path(directory).absolute()
        self.path = self.directory / FILENAME

        self.verify_directory(self.directory)

    @staticmethod
    def verify_directory(directory):
        info = directory.lstat()

        if (
            not stat.S_ISDIR(info.st_mode)
            or info.st_uid != os.geteuid()
            or stat.S_IMODE(info.st_mode) != 0o700
        ):
            raise StateError(
                "Directorio de estado no autorizado"
            )

    def validate(self, data):
        expected = {
            "version",
            "mode",
            "phase",
            "recovery_dir",
            "created_at",
            "updated_at",
            *PATTERNS,
        }

        if not isinstance(data, dict):
            raise StateError("Estado invalido")

        if set(data) != expected:
            raise StateError("Campos de estado invalidos")

        if (
            data["version"] != 1
            or data["mode"] != "supervised"
        ):
            raise StateError(
                "Formato de estado no autorizado"
            )

        if (
            not isinstance(data["phase"], str)
            or data["phase"] not in TRANSITIONS
        ):
            raise StateError("Fase invalida")

        for field, pattern in PATTERNS.items():
            value = data[field]

            if (
                not isinstance(value, str)
                or not re.fullmatch(pattern, value)
            ):
                raise StateError(
                    f"Campo invalido: {field}"
                )

        if data["previous"] == data["target"]:
            raise StateError(
                "Origen y destino deben ser diferentes"
            )

        if (
            data["previous_image_id"]
            == data["target_image_id"]
        ):
            raise StateError(
                "Imagenes deben ser diferentes"
            )

        if not isinstance(data["recovery_dir"], str):
            raise StateError(
                "Ruta de recuperacion invalida"
            )

        recovery = Path(data["recovery_dir"])

        if (
            recovery.parent != self.directory
            or not re.fullmatch(
                r"build-[A-Za-z0-9]{8}",
                recovery.name,
            )
        ):
            raise StateError(
                "Ruta de recuperacion no autorizada"
            )

        self.verify_directory(recovery)

        for field in ("created_at", "updated_at"):
            try:
                timestamp = datetime.fromisoformat(
                    data[field]
                )

                if timestamp.utcoffset() != timezone.utc.utcoffset(None):
                    raise ValueError

            except (TypeError, ValueError):
                raise StateError(
                    "Fecha de estado invalida"
                ) from None

    def read(self):

        fd = os.open(
            self.path,
            os.O_RDONLY
            | os.O_NOFOLLOW
            | os.O_NONBLOCK,
        )

        with os.fdopen(
            fd,
            "r",
            encoding="utf-8",
        ) as source:

            info = os.fstat(source.fileno())

            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_uid != os.geteuid()
                or stat.S_IMODE(info.st_mode) != 0o600
                or info.st_size > 8192
            ):
                raise StateError(
                    "Archivo de estado no autorizado"
                )

            try:
                data = json.load(source)
            except (ValueError, UnicodeError):
                raise StateError(
                    "Estado ilegible o formato anterior"
                ) from None

        self.validate(data)

        return data

    def write(self, data, create=False):

        self.validate(data)

        fd, name = tempfile.mkstemp(
            prefix=".release-state-",
            dir=self.directory,
        )

        temporary = Path(name)

        try:
            with os.fdopen(
                fd,
                "w",
                encoding="utf-8",
            ) as destination:

                os.fchmod(
                    destination.fileno(),
                    0o600,
                )

                json.dump(
                    data,
                    destination,
                    indent=2,
                    sort_keys=True,
                )

                destination.write("\n")
                destination.flush()

                os.fsync(destination.fileno())

            if create:
                # No sobrescribir un despliegue pendiente.
                os.link(temporary, self.path)
            else:
                # Actualizacion atomica del estado.
                os.replace(temporary, self.path)

            sync_directory(self.directory)

        finally:
            temporary.unlink(missing_ok=True)

    def initialize(self, **metadata):

        now = utc_now()

        data = {
            **metadata,
            "version": 1,
            "mode": "supervised",
            "phase": "PREPARED",
            "created_at": now,
            "updated_at": now,
        }

        self.write(data, create=True)

        return data

    def advance(self, expected, target):

        data = self.read()

        if data["phase"] != expected:
            raise StateError(
                "La fase actual no coincide"
            )

        if target not in TRANSITIONS[expected]:
            raise StateError(
                "Transicion de fase no autorizada"
            )

        data["phase"] = target
        data["updated_at"] = utc_now()

        self.write(data)

        return data


def main():

    parser = argparse.ArgumentParser(
        description="Gestionar estado de despliegue SJ"
    )

    parser.add_argument(
        "--state-dir",
        type=Path,
        required=True,
    )

    commands = parser.add_subparsers(
        dest="command",
        required=True,
    )

    init = commands.add_parser("init")

    for field in PATTERNS:
        init.add_argument(
            "--" + field.replace("_", "-"),
            required=True,
        )

    init.add_argument(
        "--recovery-dir",
        required=True,
    )

    advance = commands.add_parser("advance")

    advance.add_argument(
        "--from-phase",
        choices=TRANSITIONS,
        required=True,
    )

    advance.add_argument(
        "--to-phase",
        choices=TRANSITIONS,
        required=True,
    )

    commands.add_parser("status")

    args = parser.parse_args()

    try:
        state = ReleaseState(args.state_dir)

        if args.command == "init":
            metadata = {
                field: getattr(args, field)
                for field in PATTERNS
            }

            metadata["recovery_dir"] = args.recovery_dir

            result = state.initialize(**metadata)

        elif args.command == "advance":

            result = state.advance(
                args.from_phase,
                args.to_phase,
            )

        else:
            result = state.read()

    except (StateError, OSError) as error:

        if isinstance(error, StateError):
            print(f"ERROR: {error}")
        else:
            print(
                "ERROR: Operacion de estado no confirmada"
            )

        return 1

    print(json.dumps(result, indent=2))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
