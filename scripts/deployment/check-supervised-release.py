#!/usr/bin/env python3

"""Politica de autorizacion de despliegues supervisados SJ."""

import argparse
import re
import subprocess
from pathlib import Path


APPROVED_SOURCE = (
    "f091462c61a9653294436696e113b4d960ee856b"
)

APPROVED_INFRASTRUCTURE = (
    "d80f96a19c365b59b95801101028dbce7f8b90b7"
)

PROTECTED_PATHS = (
    "prisma/schema.prisma",
    "prisma/migrations",
    "prisma.config.ts",
    "compose.vps-app.yaml",
    ".env.vps.example",
)

EXPECTED_CHANGES = {
    "M\t.env.vps.example",
    "M\tcompose.vps-app.yaml",
    "M\tprisma/schema.prisma",
    (
        "A\tprisma/migrations/"
        "20261204184259_add_login_rate_limit/migration.sql"
    ),
}


class AuthorizationError(Exception):
    """La version no cumple la politica autorizada."""


def git(repo: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        check=False,
    )

    if result.returncode != 0:
        raise AuthorizationError(
            f"Operacion Git fallida: {args[0]}"
        )

    return result.stdout.strip()


def validate_sha(value: str) -> None:
    if not re.fullmatch(r"[a-f0-9]{40}", value):
        raise AuthorizationError(
            "Se requiere un SHA completo de 40 caracteres"
        )


def verify_commit(repo: Path, sha: str) -> None:
    validate_sha(sha)

    resolved = git(
        repo,
        "rev-parse",
        "--verify",
        f"{sha}^{{commit}}",
    )

    if resolved != sha:
        raise AuthorizationError(
            "Referencia de commit incorrecta"
        )


def verify_ancestor(
    repo: Path,
    ancestor: str,
    descendant: str,
) -> None:
    git(
        repo,
        "merge-base",
        "--is-ancestor",
        ancestor,
        descendant,
    )


def protected_changes(
    repo: Path,
    source: str,
    target: str,
) -> set[str]:
    output = git(
        repo,
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--name-status",
        source,
        target,
        "--",
        *PROTECTED_PATHS,
    )

    return set(output.splitlines())


def authorize(
    repo: Path,
    active: str,
    target: str,
) -> None:
    verify_commit(repo, active)
    verify_commit(repo, target)
    verify_commit(repo, APPROVED_INFRASTRUCTURE)

    if active != APPROVED_SOURCE:
        raise AuthorizationError(
            "Version activa no autorizada para esta transicion"
        )

    remote_main = git(
        repo,
        "rev-parse",
        "--verify",
        "refs/remotes/origin/main^{commit}",
    )

    if target != remote_main:
        raise AuthorizationError(
            "El destino no coincide con origin/main"
        )

    verify_ancestor(
        repo,
        active,
        APPROVED_INFRASTRUCTURE,
    )

    verify_ancestor(
        repo,
        APPROVED_INFRASTRUCTURE,
        target,
    )

    changes = protected_changes(
        repo,
        active,
        target,
    )

    if changes != EXPECTED_CHANGES:
        raise AuthorizationError(
            "Cambios protegidos distintos de los autorizados"
        )

    additional = protected_changes(
        repo,
        APPROVED_INFRASTRUCTURE,
        target,
    )

    if additional:
        raise AuthorizationError(
            "Infraestructura distinta de la aprobada en PR 41"
        )

    print("OK: Version activa autorizada")
    print("OK: SHA destino coincide con origin/main")
    print("OK: Historial fast-forward")
    print("OK: Cambios protegidos autorizados")
    print("OK: Infraestructura identica a PR 41")

    print(f"Origen: {active}")
    print(f"Destino: {target}")

    print("RESULTADO POLITICA: PASS")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Validar politica de despliegue supervisado SJ"
        )
    )

    parser.add_argument(
        "--repo",
        required=True,
        type=Path,
    )

    parser.add_argument(
        "--active",
        required=True,
    )

    parser.add_argument(
        "--target",
        required=True,
    )

    args = parser.parse_args()

    try:
        authorize(
            args.repo.resolve(),
            args.active,
            args.target,
        )
    except AuthorizationError as error:
        print(f"ERROR: {error}")
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
