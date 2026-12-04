#!/usr/bin/env python3
"""SJ Abogados - CI gate para despliegues desde main."""

import json
import re
import sys

from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

REPO = "Jajaime/abogadosSJ"
WORKFLOW = "AbogadosSJ CI"

API = f"https://api.github.com/repos/{REPO}"

TOKEN_FILE = Path("/etc/sj-abogados/github-api-token")

REQUIRED_JOBS = {
    "Quality and Security",
    "PostgreSQL Integration",
    "Playwright E2E",
    "Docker Build and Smoke Test",
}


def get_json(path):
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "sj-vps-ci-gate",
        "X-GitHub-Api-Version": "2022-11-28",
    }

    if TOKEN_FILE.is_file():
        token = TOKEN_FILE.read_text(
            encoding="utf-8"
        ).strip()

        if token:
            headers["Authorization"] = f"Bearer {token}"

    request = Request(
        f"{API}{path}",
        headers=headers,
    )

    with urlopen(request, timeout=20) as response:
        return json.load(response)


def main():
    if len(sys.argv) != 2:
        print("Uso: check-github-ci.py SHA_COMPLETO")
        return 1

    sha = sys.argv[1]

    if not re.fullmatch(r"[a-f0-9]{40}", sha):
        print("ERROR: Se requiere SHA completo de 40 caracteres")
        return 1

    query = urlencode({
        "head_sha": sha,
        "branch": "main",
        "event": "push",
        "per_page": 100,
    })

    runs = get_json(
        f"/actions/workflows/ci.yml/runs?{query}"
    )["workflow_runs"]

    matched = [
        run for run in runs
        if run.get("name") == WORKFLOW
        and run.get("head_sha") == sha
        and run.get("head_branch") == "main"
        and run.get("event") == "push"
    ]

    if not matched:
        print("CI NO LISTA: No existe ejecucion para este commit")
        return 2

    run = max(
        matched,
        key=lambda item: (
            item.get("created_at", ""),
            item["id"],
        ),
    )

    print(f"Commit: {sha}")
    print(f"Workflow: {WORKFLOW}")
    print(f"Ejecucion: #{run['run_number']}")
    print(f"Estado: {run.get('status')}")
    print(f"Resultado: {run.get('conclusion')}")

    if run.get("status") != "completed":
        print("CI NO LISTA: Ejecucion pendiente")
        return 2

    if run.get("conclusion") != "success":
        print("CI RECHAZADA: Workflow no exitoso")
        return 2

    run_id = int(run["id"])
    attempt = int(run["run_attempt"])

    jobs = get_json(
        f"/actions/runs/{run_id}/attempts/"
        f"{attempt}/jobs?per_page=100"
    )["jobs"]

    approved = set()

    for job in jobs:
        name = job.get("name")

        if name not in REQUIRED_JOBS:
            continue

        status = job.get("status")
        conclusion = job.get("conclusion")

        print(f"{name}: {status}/{conclusion}")

        if status == "completed" and conclusion == "success":
            approved.add(name)
        else:
            print(f"CI RECHAZADA: {name}")
            return 2

    missing = REQUIRED_JOBS - approved

    if missing:
        print("CI NO LISTA: Faltan jobs requeridos")
        for name in sorted(missing):
            print(f" - {name}")
        return 2

    print(f"CI OK: 4 jobs aprobados para {sha[:12]}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(
            f"ERROR CI: No fue posible verificar GitHub "
            f"({type(exc).__name__})",
            file=sys.stderr,
        )
        sys.exit(1)
