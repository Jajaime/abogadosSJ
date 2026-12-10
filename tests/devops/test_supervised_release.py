"""Pruebas aisladas de la politica de despliegue supervisado."""

import contextlib
import importlib.util
import io
import subprocess
import tempfile
import unittest

from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]

POLICY_PATH = (
    ROOT
    / "scripts"
    / "deployment"
    / "check-supervised-release.py"
)

SPEC = importlib.util.spec_from_file_location(
    "supervised_release",
    POLICY_PATH,
)

if SPEC is None or SPEC.loader is None:
    raise RuntimeError("No se pudo cargar la politica")

policy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(policy)


class SupervisedReleaseTests(unittest.TestCase):

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(
            prefix="sj-release-policy-"
        )

        self.addCleanup(self.tmp.cleanup)

        self.repo = Path(self.tmp.name)

        self.git("init", "-q")

        self.git("config", "user.name", "SJ QA")
        self.git("config", "user.email", "qa@example.invalid")
        self.git("config", "commit.gpgsign", "false")
        self.git("config", "core.hooksPath", "/dev/null")

        self.write(
            "prisma/schema.prisma",
            "// Esquema inicial\n",
        )

        self.write(
            "prisma.config.ts",
            "// Configuracion Prisma inicial\n",
        )

        self.write(
            "compose.vps-app.yaml",
            "# Compose inicial\n",
        )

        self.write(
            ".env.vps.example",
            "# Variables iniciales\n",
        )

        self.write(
            "prisma/migrations/20260101000000_initial/migration.sql",
            "-- Migracion inicial\n",
        )

        self.source = self.commit("Version inicial")

        self.write(
            "prisma/schema.prisma",
            "// Esquema inicial\n// LoginRateLimit\n",
        )

        self.write(
            "compose.vps-app.yaml",
            "# Compose inicial\n# HMAC\n",
        )

        self.write(
            ".env.vps.example",
            "# Variables iniciales\nLOGIN_RATE_LIMIT_SECRET=REEMPLAZAR\n",
        )

        self.write(
            "prisma/migrations/"
            "20261204184259_add_login_rate_limit/migration.sql",
            "-- Migracion autorizada\n",
        )

        self.approved = self.commit(
            "Infraestructura autorizada"
        )

        self.set_remote_main(self.approved)

        patch_source = patch.object(
            policy,
            "APPROVED_SOURCE",
            self.source,
        )

        patch_infra = patch.object(
            policy,
            "APPROVED_INFRASTRUCTURE",
            self.approved,
        )

        patch_source.start()
        patch_infra.start()

        self.addCleanup(patch_source.stop)
        self.addCleanup(patch_infra.stop)

    def git(self, *args):
        result = subprocess.run(
            ["git", "-C", str(self.repo), *args],
            capture_output=True,
            text=True,
            check=True,
        )

        return result.stdout.strip()

    def write(self, name, content):
        path = self.repo / name

        path.parent.mkdir(
            parents=True,
            exist_ok=True,
        )

        path.write_text(
            content,
            encoding="utf-8",
        )

    def commit(self, message):
        self.git("add", "--all")

        self.git(
            "commit",
            "-q",
            "-m",
            message,
        )

        return self.git("rev-parse", "HEAD")

    def set_remote_main(self, sha):
        self.git(
            "update-ref",
            "refs/remotes/origin/main",
            sha,
        )

    def authorize(self, active, target):
        with contextlib.redirect_stdout(io.StringIO()):
            policy.authorize(
                self.repo,
                active,
                target,
            )

    def test_01_accepts_approved_transition(self):
        self.authorize(
            self.source,
            self.approved,
        )

    def test_02_accepts_non_protected_changes(self):
        self.write(
            "docs/deployment.md",
            "# Documentacion adicional\n",
        )

        target = self.commit(
            "Actualizar documentacion"
        )

        self.set_remote_main(target)

        self.authorize(self.source, target)

    def test_03_rejects_short_sha(self):
        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "SHA completo",
        ):
            self.authorize(
                self.source[:7],
                self.approved,
            )

    def test_04_rejects_unapproved_active_version(self):
        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "Version activa no autorizada",
        ):
            self.authorize(
                self.approved,
                self.approved,
            )

    def test_05_rejects_target_outside_main(self):
        self.write(
            "README.md",
            "# Otro commit\n",
        )

        target = self.commit(
            "Commit fuera de origin/main"
        )

        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "no coincide con origin/main",
        ):
            self.authorize(
                self.source,
                target,
            )

    def test_06_rejects_extra_schema_change(self):
        self.write(
            "prisma/schema.prisma",
            "// Esquema adicional no autorizado\n",
        )

        target = self.commit(
            "Cambio de esquema no autorizado"
        )

        self.set_remote_main(target)

        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "Infraestructura distinta",
        ):
            self.authorize(self.source, target)

    def test_07_rejects_extra_migration(self):
        self.write(
            "prisma/migrations/"
            "20261210000000_unapproved/migration.sql",
            "-- Migracion no autorizada\n",
        )

        target = self.commit(
            "Migracion adicional"
        )

        self.set_remote_main(target)

        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "Cambios protegidos distintos",
        ):
            self.authorize(self.source, target)

    def test_08_rejects_extra_compose_change(self):
        self.write(
            "compose.vps-app.yaml",
            "# Compose no autorizado\n",
        )

        target = self.commit(
            "Cambio Compose no autorizado"
        )

        self.set_remote_main(target)

        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "Infraestructura distinta",
        ):
            self.authorize(self.source, target)

    def test_09_rejects_modified_approved_migration(self):
        self.write(
            "prisma/migrations/"
            "20261204184259_add_login_rate_limit/migration.sql",
            "-- Migracion original modificada\n",
        )

        target = self.commit(
            "Alterar migracion autorizada"
        )

        self.set_remote_main(target)

        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "Infraestructura distinta",
        ):
            self.authorize(self.source, target)

    def test_10_rejects_prisma_config_change(self):
        self.write(
            "prisma.config.ts",
            "// Configuracion no autorizada\n",
        )

        target = self.commit(
            "Cambio de configuracion Prisma"
        )

        self.set_remote_main(target)

        with self.assertRaisesRegex(
            policy.AuthorizationError,
            "Cambios protegidos distintos",
        ):
            self.authorize(self.source, target)


if __name__ == "__main__":
    unittest.main(verbosity=2)
